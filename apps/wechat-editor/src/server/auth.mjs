import { validateEmail } from './auth/user-store.mjs';
import { createMailQuota } from './auth/email-verification.mjs';
import { ownerPassword } from './auth/owner-password.mjs';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const AUTH_COOKIE_NAME = 'open_wechat_editor_session';

function envFlag(value) {
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left ?? ''));
  const b = Buffer.from(String(right ?? ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

function sign(value, secret) {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

function parseCookies(header = '') {
  return Object.fromEntries(String(header).split(';').map((part) => part.trim().split('=')));
}

export function getClientAddress(request) {
  // Do not trust a client-supplied X-Forwarded-For header unless a trusted
  // reverse proxy is explicitly configured in front of this service.
  if (process.env.EDITOR_TRUST_PROXY === '1' && request.headers?.['x-real-ip']) return request.headers['x-real-ip'];
  return String(request.socket?.remoteAddress || 'unknown').trim() || 'unknown';
}

export function isSecureRequest(request) {
  const forwarded = request.headers?.['x-forwarded-proto'] || request.headers?.['X-Forwarded-Proto'];
  if (forwarded && process.env.EDITOR_TRUST_PROXY === '1') return String(forwarded).split(',')[0].trim().toLowerCase() === 'https';
  return Boolean(request.socket?.encrypted);
}

export function createAuth(options = {}) {
  const hasOptionCredentials = options.username !== undefined || options.password !== undefined;
  const username = String(options.username ?? process.env.EDITOR_AUTH_USER ?? '').trim();
  const password = String(options.password ?? process.env.EDITOR_AUTH_PASSWORD ?? '');
  const userStore = options.userStore || null;
  const verificationStore = options.verificationStore || null;
  const mailer = options.mailer || null;
  const membersOnly = options.membersOnly ?? envFlag(process.env.EDITOR_MEMBERS_ONLY);
  const registrationEnabled = !membersOnly && (options.registrationEnabled ?? envFlag(process.env.EDITOR_REGISTRATION_ENABLED));
  const emailLoginEnabled = options.emailLoginEnabled ?? envFlag(process.env.EDITOR_EMAIL_LOGIN_ENABLED);
  const reserveMail = options.directory && createMailQuota({
    directory: options.directory, limit: Number(options.mailLimit ?? process.env.MAIL_DAILY_LIMIT ?? 100),
  });
  const explicitlyEnabled = membersOnly || (options.enabled !== undefined
    ? Boolean(options.enabled)
    : process.env.EDITOR_AUTH_ENABLED !== undefined
      ? envFlag(process.env.EDITOR_AUTH_ENABLED)
      : hasOptionCredentials || Boolean(username && password));
  if (explicitlyEnabled && (!username || !password)) {
    throw new Error('启用编辑器登录需要同时配置 EDITOR_AUTH_USER 和 EDITOR_AUTH_PASSWORD。');
  }

  const sessionSecret = String(options.sessionSecret ?? process.env.EDITOR_SESSION_SECRET ?? randomBytes(32).toString('hex'));
  const sessionTtlMs = Number(options.sessionTtlMs || 8 * 60 * 60 * 1000);
  const maxAttempts = Math.max(1, Number(options.maxAttempts || 5));
  const windowMs = Math.max(1000, Number(options.windowMs || 15 * 60 * 1000));
  const cooldownMs = Math.max(1000, Number(options.cooldownMs || 30 * 1000));
  const owner = options.directory && username && password ? ownerPassword(options.directory, username) : null;
  const sessions = new Map();
  const deliveries = new Map();
  const operations = new Set();

  async function exclusive(key, operation) {
    if (operations.has(key)) throw Object.assign(new Error('账号操作进行中，请稍后再试。'), { status: 409 });
    operations.add(key);
    try {
      return await operation();
    } finally {
      operations.delete(key);
    }
  }

  function features() {
    const mail = Boolean(!membersOnly && enabled() && mailer?.canVerify && verificationStore && userStore && reserveMail);
    return {
      fixed: Boolean(owner), registration: registrationIsEnabled() && mail, emailReset: mail,
      emailLogin: Boolean(emailLoginEnabled && mail),
    };
  }

  function throttle(request, email) {
    const now = Date.now();
    for (const [key, times] of deliveries) {
      if (times.at(-1) <= now - 3600000) deliveries.delete(key);
    }
    const keys = ['ip:' + getClientAddress(request), 'email:' + validateEmail(email)];
    const recent = keys.map(key => (deliveries.get(key) || []).filter(time => time > now - 3600000));
    if (recent.some(times => times.at(-1) > now - 60000)) {
      throw Object.assign(new Error('请求过于频繁，请一分钟后重试。'), { status: 429 });
    }
    if (recent[0].length >= 10 || recent[1].length >= 5) {
      throw Object.assign(new Error('验证码发送已达每小时上限，请稍后重试。'), { status: 429 });
    }
    keys.forEach((key, index) => deliveries.set(key, [...recent[index], now]));
  }

  async function deliver(email, purpose, key) {
    await reserveMail();
    const issued = await verificationStore.issue(key);
    try {
      const sent = await mailer.sendVerificationCode({ email, ...issued, purpose });
      if (!sent?.sent) throw new Error();
      return { expiresAt: issued.expiresAt };
    } catch {
      await verificationStore.revoke(key);
      throw Object.assign(new Error('验证码发送失败，请稍后重试。'), { code: 'MAIL_SEND_FAILED', status: 502 });
    }
  }

  function emailLoginAddress(value) {
    if (!features().emailLogin) throw Object.assign(new Error('邮箱验证码登录尚未开启。'), { status: 403 });
    const email = validateEmail(value);
    if (email === username.toLowerCase()) {
      throw Object.assign(new Error('该账号请使用密码登录。'), { status: 403 });
    }
    return email;
  }

  async function requestEmailLogin(value) {
    const email = emailLoginAddress(value);
    return exclusive(email, () => deliver(email, '登录', 'login ' + email));
  }

  async function verifyEmailLogin(request, value, code) {
    const email = emailLoginAddress(value);
    return exclusive(email, async () => {
      const result = await verificationStore.verify('login ' + email, code);
      if (!result.ok) throw Object.assign(new Error('验证码有误或已失效，请重新确认。'), { status: 400 });
      const user = await userStore.signInVerified(email);
      return startSession(request, user.email, user.id);
    });
  }

  async function sendReset(value) {
    if (!features().emailReset) throw Object.assign(new Error('邮件恢复尚未启用。'), { status: 403 });
    const email = validateEmail(value);
    const user = await userStore.getByEmail(email);
    if (user?.status !== 'active' || email === username.toLowerCase()) return;
    await exclusive(email, () => deliver(email, '重置密码', 'reset ' + email));
  }

  async function replacePassword(request, body, reset) {
    const session = inspect(request);
    if (!reset && !session.ownerId) throw Object.assign(new Error('请先登录。'), { status: 401 });
    const name = String(reset ? body.username : session.username).trim();
    const fixed = reset ? name === username && Boolean(owner) : session.ownerId.startsWith('legacy:');
    const next = String(body.newPassword || '');
    const invalid = () => Object.assign(new Error('原密码或恢复码有误，请重新确认。'), { status: 400 });
    if (next.length < 12 || next.length > 256) throw Object.assign(new Error('密码需要 12 至 256 个字符。'), { status: 400 });
    if (!reset) {
      const proof = await login(request, name, String(body.currentPassword || ''), true);
      if (!proof.ok || proof.ownerId !== session.ownerId) throw invalid();
    }
    if (fixed) {
      await owner.replace(next, reset ? String(body.code || '') : undefined);
    } else {
      if (reset) {
        if (!features().emailReset) throw invalid();
        const result = await verificationStore.verify('reset ' + validateEmail(name), body.code);
        if (!result.ok) throw invalid();
      }
      await userStore.setPassword(name, next);
    }
    if (!fixed) {
      await verificationStore.revoke('login ' + name.toLowerCase());
      await verificationStore.revoke('reset ' + name.toLowerCase());
    }
    passwordVersion++;
    for (const [id, active] of sessions) {
      if (active.username.toLowerCase() === name.toLowerCase()) sessions.delete(id);
    }
    attempts.delete(getClientAddress(request));
  }

  const attempts = new Map();

  function cleanup() {
    const now = Date.now();
    for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
    for (const [address, record] of attempts) {
      if (record.blockedUntil <= now && now - record.firstAt > windowMs) attempts.delete(address);
    }
  }

  function enabled() {
    return explicitlyEnabled || Boolean((registrationEnabled || emailLoginEnabled) && userStore);
  }

  function registrationIsEnabled() {
    return Boolean(registrationEnabled && userStore && verificationStore);
  }

  function inspect(request) {
    if (!enabled()) return { authenticated: true, username: null, ownerId: null };
    cleanup();
    const value = parseCookies(request.headers?.cookie || '')[AUTH_COOKIE_NAME];
    if (!value) return { authenticated: false, username: null, ownerId: null };
    const [id, signature] = String(value).split('.');
    if (!id || !signature || !safeEqual(signature, sign(id, sessionSecret))) return { authenticated: false, username: null, ownerId: null };
    const session = sessions.get(id);
    if (!session || session.expiresAt <= Date.now()) {
      sessions.delete(id);
      return { authenticated: false, username: null, ownerId: null };
    }
    return { authenticated: true, username: session.username, ownerId: session.ownerId || null };
  }

  function cookieHeaders(request, value, maxAge) {
    const secure = isSecureRequest(request) ? '; Secure' : '';
    return `${AUTH_COOKIE_NAME}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Lax${secure}`;
  }

  function clearCookie(request) {
    return cookieHeaders(request, '', 0);
  }

  function rateLimit(address) {
    const now = Date.now();
    const existing = attempts.get(address);
    if (!existing || now - existing.firstAt > windowMs) {
      const next = { count: 0, firstAt: now, blockedUntil: 0 };
      attempts.set(address, next);
      return next;
    }
    return existing;
  }

  let passwordVersion = 0;
  async function login(request, suppliedUsername, suppliedPassword, verifyOnly = false) {
    const version = passwordVersion;
    if (!enabled()) return { ok: true, authenticated: true, username: null, ownerId: null, setCookie: null };
    const address = getClientAddress(request);
    const record = rateLimit(address);
    if (record.blockedUntil > Date.now()) {
      return { ok: false, status: 429, code: 'AUTH_RATE_LIMITED', message: '登录尝试过于频繁，请稍后再试。', retryAfter: Math.ceil((record.blockedUntil - Date.now()) / 1000) };
    }

    let valid = false;
    let authenticatedUsername = username;
    let ownerId = `legacy:${username}`;
    if (userStore && String(suppliedUsername).trim().toLowerCase() !== username.toLowerCase()) {
      const user = await userStore.verifyCredentials(suppliedUsername, suppliedPassword);
      if (user && (!membersOnly || user.username)) {
        valid = true;
        authenticatedUsername = user.username ?? user.email;
        ownerId = user.id;
      }
    }
    if (!valid && username && password && safeEqual(suppliedUsername, username)) {
      const fallback = () => safeEqual(suppliedPassword, password);
      valid = owner ? await owner.matches(suppliedPassword, fallback) : fallback();
    }
    if (!valid || version !== passwordVersion) {
      record.count += 1;
      if (record.count >= maxAttempts) record.blockedUntil = Date.now() + cooldownMs;
      return { ok: false, status: 401, code: 'AUTH_INVALID', message: '用户名或密码不正确。' };
    }

    attempts.delete(address);
    if (verifyOnly) return { ok: true, ownerId };
    return startSession(request, authenticatedUsername, ownerId);
  }

  function startSession(request, authenticatedUsername, ownerId) {
    logout(request);
    const id = randomBytes(32).toString('base64url');
    sessions.set(id, { username: authenticatedUsername, ownerId, expiresAt: Date.now() + sessionTtlMs });
    const value = `${id}.${sign(id, sessionSecret)}`;
    return { ok: true, authenticated: true, username: authenticatedUsername, ownerId, setCookie: cookieHeaders(request, value, Math.floor(sessionTtlMs / 1000)) };
  }

  async function requestRegistration(email, suppliedPassword) {
    if (!registrationIsEnabled()) throw Object.assign(new Error('邮箱注册尚未开启，请联系部署者配置邮件服务。'), { code: 'REGISTRATION_DISABLED', status: 403 });
    if (!features().registration || String(email).trim().toLowerCase() === username.toLowerCase()) {
      throw Object.assign(new Error('邮箱注册不可用或此账号已保留。'), { status: 403 });
    }
    const address = validateEmail(email);
    return exclusive(address, async () => {
      await verificationStore.revoke('register ' + address);
      const user = await userStore.createPending({ email: address, password: suppliedPassword });
      const issued = await deliver(address, '注册', 'register ' + address);
      return { user, ...issued };
    });
  }

  async function verifyRegistration(value, code) {
    const email = validateEmail(value);
    if (!features().registration || email === username.toLowerCase()) {
      throw Object.assign(new Error('邮箱注册不可用。'), { status: 403 });
    }
    return exclusive(email, async () => {
      const result = await verificationStore.verify('register ' + email, code);
      if (!result.ok) throw Object.assign(new Error('验证码无效或已过期。'), { code: result.code, status: 400 });
      const user = await userStore.activate(email);
      if (!user) throw Object.assign(new Error('注册信息不存在，请重新申请验证码。'), { status: 404 });
      return user;
    });
  }

  function logout(request) {
    const value = parseCookies(request.headers?.cookie || '')[AUTH_COOKIE_NAME];
    const [id] = String(value || '').split('.');
    if (id) sessions.delete(id);
    return clearCookie(request);
  }

  return {
    features, throttle, sendReset, requestEmailLogin, verifyEmailLogin,
    changePassword: (request, body, reset) => exclusive('password', () => replacePassword(request, body, reset)),
    enabled, registrationEnabled: registrationIsEnabled, inspect, login, requestRegistration, verifyRegistration, logout,
    cookieName: AUTH_COOKIE_NAME,
  };
}
