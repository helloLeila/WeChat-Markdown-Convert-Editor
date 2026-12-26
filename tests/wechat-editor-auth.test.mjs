import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

async function startServer(options = {}) {
  const { createEditorServer } = await import('../scripts/start-wechat-editor.mjs');
  return { editor: createEditorServer({ host: '127.0.0.1', port: 0, ...options }) };
}

async function stopServer(editor) {
  editor.server.close();
}

async function request(editor, path, options = {}) {
  const payload = options.body || '';
  const request = {
    method: options.method || 'GET',
    url: path,
    headers: { ...(payload ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) },
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      if (payload) yield Buffer.from(payload);
    },
  };
  const response = {
    status: null,
    headers: {},
    body: '',
    writeHead(status, headers = {}) { this.status = status; this.headers = headers; return this; },
    end(body = '') { this.body = body; },
  };
  await editor.handleRequest(request, response);
  return {
    status: response.status,
    headers: new Headers(response.headers),
    async text() { return String(response.body); },
    async json() { return JSON.parse(String(response.body || '{}')); },
  };
}

test('guest mode keeps editor preview and local APIs available when auth is not configured', async () => {
  const { editor } = await startServer({ auth: { enabled: false } });
  try {
    const page = await request(editor, '/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /复制公众号格式/);

    const articles = await request(editor, '/api/articles');
    assert.equal(articles.status, 200);
  } finally {
    await stopServer(editor);
  }
});

test('email registration verifies a code, logs in, and isolates articles by owner', async () => {
  const { createEditorServer } = await import('../scripts/start-wechat-editor.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'open-wechat-registration-'));
  const sent = [];
  const { editor } = await startServer({
    configDirectory: directory,
    auth: { enabled: false, registrationEnabled: true, sessionSecret: 'registration-secret' },
    mailer: { sendVerificationCode: async (payload) => { sent.push(payload); } },
  });
  try {
    const requestCode = await request(editor, '/api/auth/register/request', { method: 'POST', body: JSON.stringify({ email: 'writer@example.com', password: 'correct horse battery staple' }) });
    assert.equal(requestCode.status, 202);
    assert.equal(sent.length, 1);
    const verified = await request(editor, '/api/auth/register/verify', { method: 'POST', body: JSON.stringify({ email: 'writer@example.com', code: sent[0].code }) });
    assert.equal(verified.status, 201);
    assert.equal((await verified.json()).user.email, 'writer@example.com');

    const login = await request(editor, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'writer@example.com', password: 'correct horse battery staple' }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const created = await request(editor, '/api/articles', { method: 'POST', headers: { cookie }, body: JSON.stringify({ title: '私有文章', markdown: '# 私有' }) });
    assert.equal(created.status, 201);
    const listed = await request(editor, '/api/articles', { headers: { cookie } });
    assert.equal((await listed.json()).articles.length, 1);
  } finally {
    await new Promise((resolve) => editor.server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('auth mode protects server APIs while leaving the editor shell and health check public', async () => {
  const { editor } = await startServer({ auth: { username: 'owner', password: 'correct horse battery staple', sessionSecret: 'test-secret' } });
  try {
    assert.equal((await request(editor, '/')).status, 200);
    const health = await request(editor, '/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, authEnabled: true });

    const session = await request(editor, '/api/auth/session');
    assert.equal(session.status, 200);
    assert.deepEqual(await session.json(), { ok: true, authenticated: false });

    const protectedResponse = await request(editor, '/api/articles');
    assert.equal(protectedResponse.status, 401);
    assert.equal((await protectedResponse.json()).code, 'AUTH_REQUIRED');
  } finally {
    await stopServer(editor);
  }
});

test('login sets an HttpOnly SameSite cookie, enables protected APIs, and logout revokes it', async () => {
  const { editor } = await startServer({ auth: { username: 'owner', password: 'correct horse battery staple', sessionSecret: 'test-secret' } });
  try {
    const failed = await request(editor, '/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'owner', password: 'wrong' }) });
    assert.equal(failed.status, 401);
    assert.deepEqual(await failed.json(), { ok: false, code: 'AUTH_INVALID', message: '用户名或密码不正确。' });

    const login = await request(editor, '/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'owner', password: 'correct horse battery staple' }) });
    assert.equal(login.status, 200);
    assert.deepEqual(await login.json(), { ok: true, authenticated: true, username: 'owner' });
    const cookie = login.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Path=\//);

    const authorized = await request(editor, '/api/articles', { headers: { cookie } });
    assert.equal(authorized.status, 200);
    assert.equal((await authorized.json()).ok, true);

    const logout = await request(editor, '/api/auth/logout', { method: 'POST', headers: { cookie } });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);

    const revoked = await request(editor, '/api/articles', { headers: { cookie } });
    assert.equal(revoked.status, 401);
  } finally {
    await stopServer(editor);
  }
});

test('repeated invalid logins enter a short cooldown without revealing account details', async () => {
  const { editor } = await startServer({ auth: { username: 'owner', password: 'correct horse battery staple', sessionSecret: 'test-secret', maxAttempts: 2, cooldownMs: 1000, windowMs: 60000 } });
  try {
    for (let index = 0; index < 2; index += 1) {
      const response = await request(editor, '/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'someone-else', password: 'wrong' }) });
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { ok: false, code: 'AUTH_INVALID', message: '用户名或密码不正确。' });
    }
    const throttled = await request(editor, '/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'owner', password: 'correct horse battery staple' }) });
    assert.equal(throttled.status, 429);
    assert.equal((await throttled.json()).code, 'AUTH_RATE_LIMITED');
  } finally {
    await stopServer(editor);
  }
});

test('rejects AppSecret submission over an insecure non-local HTTP request', async () => {
  const { editor } = await startServer({ auth: { username: 'owner', password: 'correct horse battery staple', sessionSecret: 'test-secret' } });
  try {
    const login = await request(editor, '/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'owner', password: 'correct horse battery staple' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const response = await request(editor, '/api/config', {
      method: 'PUT',
      headers: { cookie, host: '47.115.33.37:3210', 'x-forwarded-proto': 'http' },
      body: JSON.stringify({ credentials: { appId: 'wx-test', appSecret: 'secret-test' } }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'INSECURE_CREDENTIAL_TRANSPORT');
  } finally {
    await stopServer(editor);
  }
});

test('rejects cross-origin state-changing requests when an authenticated cookie is present', async () => {
  const { editor } = await startServer({ auth: { username: 'owner', password: 'correct horse battery staple', sessionSecret: 'test-secret' } });
  try {
    const login = await request(editor, '/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'owner', password: 'correct horse battery staple' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const response = await request(editor, '/api/articles', {
      method: 'POST',
      headers: { cookie, origin: 'http://attacker.example', host: '127.0.0.1:3210' },
      body: JSON.stringify({ title: '不应创建', markdown: '# 文章' }),
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'CSRF_ORIGIN_MISMATCH');
  } finally {
    await stopServer(editor);
  }
});

test('owner password changes revoke sessions and recovery codes work once across restarts', async (t) => {
  const { ownerPassword } = await import('../apps/wechat-editor/src/server/auth/owner-password.mjs');
  const { randomUUID } = await import('node:crypto');
  const directory = await mkdtemp(join(tmpdir(), 'owner-recovery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const username = 'owner';
  const initial = randomUUID();
  const changed = randomUUID();
  const recovered = randomUUID();
  const options = { configDirectory: directory, auth: { username, password: initial } };
  let { editor } = await startServer(options);
  const post = (path, body, headers = {}) => request(editor, '/api/auth/' + path, { method: 'POST', body: JSON.stringify(body), headers });
  const login = (password) => post('login', { username, password });
  const cookie = (await login(initial)).headers.get('set-cookie').split(';')[0];
  assert.equal((await request(editor, '/api/auth/accounts')).status, 403);
  assert.equal((await request(editor, '/api/auth/accounts', { headers: { cookie } })).status, 200);
  assert.equal((await post('password', { currentPassword: initial, newPassword: changed }, { cookie })).status, 200);
  assert.equal((await request(editor, '/api/auth/accounts', { headers: { cookie } })).status, 403);
  editor = (await startServer(options)).editor;
  assert.equal((await login(initial)).status, 401);
  assert.equal((await login(changed)).status, 200);
  const code = await ownerPassword(directory, username).issue();
  const reset = () => post('reset', { username, code, newPassword: recovered });
  assert.equal((await reset()).status, 200);
  assert.equal((await reset()).status, 400);
  assert.equal((await login(recovered)).status, 200);
  assert.equal((await post('login', {}, { host: 'public.example' })).status, 403);
});

test('email recovery is isolated from registration and revokes the old password', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'email-reset-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sent = [];
  const { editor } = await startServer({
    configDirectory: directory, auth: { registrationEnabled: true, enabled: false },
    mailer: { sendVerificationCode: async (item) => sent.push(item) },
  });
  const post = (path, body) => request(editor, '/api/auth/' + path, { method: 'POST', body: JSON.stringify(body) });
  const email = 'verify@example.com';
  const { randomUUID } = await import('node:crypto');
  const password = randomUUID();
  const newPassword = randomUUID();
  await post('register/request', { email, password });
  await post('register/verify', { email, code: sent[0].code });
  await editor.auth.sendReset(email);
  assert.equal((await post('reset', { username: email, code: sent[1].code, newPassword })).status, 200);
  assert.equal((await post('login', { email, password })).status, 401);
  assert.equal((await post('login', { email, password: newPassword })).status, 200);
});

async function emailFixture(t, auth = {}, mailer) {
  const directory = await mkdtemp(join(tmpdir(), 'editor-login-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sent = [];
  const options = {
    configDirectory: directory,
    auth: { emailLoginEnabled: true, enabled: false, ...auth },
    mailer: mailer || { sendVerificationCode: async message => sent.push(message) },
  };
  const { editor } = await startServer(options);
  const post = (path, data, headers = {}) => request(editor, '/api/auth/' + path, {
    method: 'POST', body: JSON.stringify(data), headers,
  });
  return { editor, options, directory, sent, post };
}

test('email login creates only after proof, consumes concurrent attempts once and reuses active accounts', async t => {
  const { editor, directory, sent, post } = await emailFixture(t);
  const { createUserStore } = await import('../apps/wechat-editor/src/server/auth/user-store.mjs');
  const users = createUserStore({ directory });
  const email = 'Writer@example.org';
  const issued = await post('email/request', { email });
  assert.equal(issued.status, 202);
  assert.deepEqual(Object.keys(await issued.json()).sort(), ['expiresAt', 'ok']);
  assert.deepEqual(await users.summary(), { pending: 0, active: 0 });
  assert.equal((await post('email/request', { email: 'another@example.org' })).status, 429);
  assert.throws(() => editor.auth.throttle({ socket: { remoteAddress: '192.0.2.2' } }, email.toLowerCase()), { status: 429 });
  const code = sent[0].code;
  const results = await Promise.all([post('email/verify', { email, code }), post('email/verify', { email, code })]);
  const success = results.filter(result => result.status === 200);
  assert.equal(success.length, 1);
  assert.equal((await post('email/verify', { email, code })).status, 400);
  const cookie = success[0].headers.get('set-cookie');
  assert.match(cookie, /HttpOnly; SameSite=Lax/);
  const session = await (await request(editor, '/api/auth/session', { headers: { cookie } })).json();
  assert.equal(session.username, email.toLowerCase());
  assert.equal((await post('login', { email, password: '' })).status, 401);
  await editor.auth.requestEmailLogin(email);
  const repeat = await post('email/verify', { email, code: sent[1].code });
  assert.equal(repeat.status, 200);
  assert.equal(session.workspaceId, (await users.getByEmail(email)).id);
  assert.deepEqual(await users.summary(), { pending: 0, active: 1 });
});

test('pending password is discarded, active passwords survive and fixed owner email is reserved', async t => {
  const { editor, directory, post, sent } = await emailFixture(t, {
    enabled: true, username: 'owner@example.org', password: crypto.randomUUID(),
  });
  const { createUserStore } = await import('../apps/wechat-editor/src/server/auth/user-store.mjs');
  const users = createUserStore({ directory });
  const email = 'alice@example.org';
  const password = crypto.randomUUID();
  await users.createPending({ email, password });
  await assert.rejects(editor.auth.requestEmailLogin('OWNER@example.org'), { status: 403 });
  await editor.auth.requestEmailLogin(email);
  const code = sent[0].code;
  const login = await post('email/verify', { email, code });
  assert.equal(login.status, 200);
  assert.equal(await users.verifyCredentials(email, password), null);
  await users.setPassword(email, password);
  await editor.auth.requestEmailLogin(email);
  assert.equal((await post('email/verify', { email, code: sent[1].code })).status, 200);
  assert.ok(await users.verifyCredentials(email, password));
  await editor.auth.sendReset(email);
  assert.equal((await post('email/verify', { email, code: sent[2].code })).status, 400);
});

test('fixed owner and email users cannot read, forge ownership or write across workspaces', async t => {
  const password = crypto.randomUUID();
  const { editor, post, sent } = await emailFixture(t, { enabled: true, username: 'admin', password });
  const owner = (await post('login', { username: 'admin', password })).headers.get('set-cookie');
  const cookies = [owner];
  for (const email of ['writer@example.org', 'reader@example.org']) {
    await editor.auth.requestEmailLogin(email);
    const response = await post('email/verify', { email, code: sent.at(-1).code });
    cookies.push(response.headers.get('set-cookie'));
  }
  const access = (cookie, path, method = 'GET', data) => request(editor, '/api/' + path, {
    method, headers: { cookie }, body: JSON.stringify(data),
  });
  const articles = [];
  for (const cookie of cookies) {
    const created = await access(cookie, 'articles', 'POST', { title: 'Private', ownerId: 'other' });
    assert.equal(created.status, 201);
    const { article } = await created.json();
    assert.notEqual(article.ownerId, 'other');
    articles.push(article);
  }
  for (const [i, cookie] of cookies.entries()) {
    const { articles: visible } = await (await access(cookie, 'articles')).json();
    assert.deepEqual(visible.map(article => article.id), [articles[i].id]);
    for (const other of articles.filter(a => a.id !== articles[i].id)) {
      for (const method of ['GET', 'PUT', 'DELETE']) {
        assert.equal((await access(cookie, 'articles/' + other.id, method, {})).status, 404);
      }
      assert.equal((await access(cookie, 'sync/tasks', 'POST', { articleId: other.id, execute: false })).status, 404);
    }
  }
  const headers = { cookie: cookies[2], 'x-editor-workspace': articles[1].ownerId };
  assert.equal((await request(editor, '/api/config', { headers })).status, 409);
  assert.equal((await access(cookies[1], 'auth/accounts')).status, 403);
  assert.equal((await access(cookies[2], 'ai/cover', 'POST', {})).status, 403);
  await access(owner, 'config', 'PUT', { credentials: { appId: 'test-owner', appSecret: crypto.randomUUID() } });
  const config = await (await access(cookies[1], 'config')).json();
  assert.deepEqual(config.credentials, { appId: '', secretConfigured: false });
});

test('email login fails closed without mail, rejects invalid recipients, cross-origin and failed delivery', async t => {
  const email = 'alice@example.org';
  const disabled = await emailFixture(t, {}, { sendUrl: '' });
  assert.equal(disabled.editor.auth.features().emailLogin, false);
  assert.equal((await disabled.post('email/request', { email })).status, 403);
  assert.equal((await disabled.post('email/verify', { email })).status, 403);
  let failedCode;
  const { post } = await emailFixture(t, {}, {
    sendVerificationCode: async ({ code }) => {
      failedCode = code;
      throw new Error('private transport detail');
    },
  });
  assert.equal((await post('email/request', { email }, { host: 'localhost', origin: 'https://other.example' })).status, 403);
  for (const invalid of ['a,b@example.com', 'a@example.com\nb@example.org', [email], 'a@example..org']) {
    assert.equal((await post('email/request', { email: invalid })).status, 400);
  }
  const response = await post('email/request', { email });
  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /private transport detail/);
  assert.equal((await post('email/verify', { email, code: failedCode })).status, 400);
});

test('mail reservations survive restarts and concurrent recipients share the limit', async t => {
  const { editor, options, sent } = await emailFixture(t, { mailLimit: 1 });
  const results = await Promise.allSettled(['a', 'b'].map(name => editor.auth.requestEmailLogin(name + '@example.org')));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(sent.length, 1);
  const restarted = await startServer(options);
  await assert.rejects(restarted.editor.auth.requestEmailLogin('c@example.org'), { status: 429 });
});

test('members-only mode admits provisioned users and the owner, even with mail configured', async t => {
  const { createUserStore } = await import('../apps/wechat-editor/src/server/auth/user-store.mjs');
  const password = crypto.randomUUID();
  const { editor, directory, post, sent } = await emailFixture(t, {
    membersOnly: true, username: 'admin', password, registrationEnabled: true,
  });
  const store = createUserStore({ directory });
  const members = ['first', 'second'].map(username => ({ username, password: crypto.randomUUID() }));
  await assert.rejects(store.createMembers([...members, { username: 'ADMIN', password }], 'admin'));
  assert.equal((await store.summary()).active, 0);
  const created = await store.createMembers(members, 'admin');
  assert.equal(created.length, 2);
  assert.notEqual(created[0].id, created[1].id);
  assert.ok(created.every(user => !('passwordHash' in user)));
  await assert.rejects(store.createMembers(members, 'admin'));
  const email = 'existing@example.org';
  await store.signInVerified(email);
  await store.setPassword(email, password);
  assert.equal((await post('login', { username: email, password })).status, 401);
  assert.equal((await post('email/request', { email })).status, 403);
  assert.equal((await post('register/request', { email, password })).status, 403);
  assert.equal((await post('reset/request', { email })).status, 403);
  assert.equal(sent.length, 0);
  assert.equal((await post('login', { username: 'admin', password })).status, 200);
  const cookies = [];
  for (const member of members) {
    const login = await post('login', member);
    assert.equal(login.status, 200);
    cookies.push(login.headers.get('set-cookie'));
  }
  const headers = { cookie: cookies[0] };
  assert.equal((await request(editor, '/api/auth/accounts', { headers })).status, 403);
  const saved = await request(editor, '/api/articles', { method: 'POST', headers, body: JSON.stringify({ title: 'private' }) });
  const { article } = await saved.json();
  assert.equal(article.ownerId, created[0].id);
  assert.equal((await request(editor, '/api/articles/' + article.id, { headers: { cookie: cookies[1] } })).status, 404);
  const newPassword = crypto.randomUUID();
  assert.equal((await post('password', { currentPassword: members[0].password, newPassword }, headers)).status, 200);
  assert.equal((await request(editor, '/api/articles', { headers })).status, 401);
  assert.equal((await post('login', members[0])).status, 401);
  assert.equal((await post('login', { username: members[0].username, password: newPassword })).status, 200);
  assert.equal((await post('login', members[1])).status, 200);
});
