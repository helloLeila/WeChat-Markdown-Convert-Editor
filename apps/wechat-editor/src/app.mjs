import { coverChoices, SAMPLE_COVERS } from './cover-selection.mjs';
import { verifyReviewDraft } from './review-handoff.mjs';
import { normalizePastedMarkdown, renderMarkdown } from './markdown-renderer.mjs?v=20260904-3';
import { formatMarkdownSelection, normalizeLegacyMultilineFormatting } from './toolbar-format.mjs?v=20260904-8';
import { inlineWechatHtml } from './wechat-html.mjs?v=20261226-2';

const STORAGE_KEY = 'open-wechat-editor:prototype:v1';
const MASKED_APP_SECRET = '••••••••';
const DEFAULT_MARKDOWN = `# CubeSandbox 进程管理

我想在沙箱里跑个冒烟测试。启动一个 HTTP 服务，用 curl 发个请求，然后关掉服务。用早期的 CubeSandbox SDK 写完这三行，程序卡在了第一行。

\`commands.run()\` 要等命令退出才返回。服务在等请求，发请求的代码却在等服务退出。

![CubeSandbox 进程管理架构](/assets/covers/cubesandbox.jpg)

## 启动命令，应该等到哪一步？

我给 Python、Node.js 和 Go 三端 SDK 补后台执行能力时，沙箱里的 \`cube-envd\` 已经提供了进程接口。要改的是客户端把控制权交还给调用方的时机。

以 Python 为例。假设 \`sb\` 是一个已经连上的沙箱，下面几行就能拿到后台进程的句柄，再断开、重连。

\`\`\`python
cmd = "python3 -m http.server 8000"
job = sb.commands.run(cmd, background=True)
pid = job.pid
job.disconnect()
job = sb.commands.connect(pid)
\`\`\`

这中间只启动了一次 Python。第一次调用走 \`Start\`，最后一行走 \`Connect\`。两次调用都要从响应流里读到携带 PID 的 \`start\` 事件，才能把句柄交给调用方。赶在它前面到达的心跳帧得跳过去。

> 拿到了 PID，8000 端口就一定能连上吗？

进程刚启动时，Python 可能还在导入模块。冒烟测试得给服务留出启动时间，在限定时间内轮询端口，等它开始监听，再发业务请求。测试结束后，用 \`sb.commands.kill(pid)\` 清理进程。

## 从字节流里读出一条日志

查进程列表，发一条请求就能拿到一份结果。看日志就麻烦些，同一条 HTTP 响应里会陆续收到许多条消息。

| 接口 | 返回方式 |
| --- | --- |
| Start、Connect | 持续返回事件 |
| List、SendInput | 单次 JSON 响应 |
| CloseStdin、SendSignal | 单次 JSON 响应 |

流式接口用 5 个字节标记每一帧的开头。第一个字节是标志位，后面四个字节按大端序存放负载长度。举个例子，读到 \`00 00 00 00 1A\`，接下来就得收齐 26 个字节，才能解析这一帧的 JSON。

解析成功，日志照样可能乱码。比如子进程打印了一个「中」字，UTF-8 编码是 \`E4 B8 AD\`。把两个输出事件里的 stdout 分别做 Base64 解码，前一段可能只拿到 \`E4 B8\`，后一段才拿到 \`AD\`。

试着在 Python 里把这个字拆开：

\`\`\`python
import codecs

utf8 = codecs.getincrementaldecoder("utf-8")
decoder = utf8()
a = decoder.decode(bytes.fromhex("E4 B8"))
b = decoder.decode(bytes.fromhex("AD"))
assert (a, b) == ("", "中")
\`\`\`

第一回调用返回空字符串。那两个字节暂存在解码器里，下一回才拼出完整的字。stdout 和 stderr 得各用一个解码器，流结束时再分别收尾。否则两路日志交替到达，错误输出里的第一个字节就可能接到标准输出的半个汉字后面。

## 断开连接以后，谁还活着？

联调时，我在容器里单独启动了真实的 \`cube-envd\`。先启动一个常驻进程，记下 PID，断开输出流，再查进程列表。原来的 PID 还在，这时调用 \`connect(pid)\` 就能继续读它的输出。

这个验证有个前提：**同一个沙箱实例，原进程仍在运行。** 如果中途回滚过快照，即使进程列表里又出现了相同的数字，也得先核对它现在指向谁。`;

const THEME_ALIASES = Object.freeze({ 'editorial-red': 'editorial-green' });
let THEMES = {
  'clear-reading': {
    id: 'clear-reading', name: '清晰阅读', primary: '#176b5b', primaryDark: '#10483d', accent: '#79a691',
    text: '#252a2e', heading: '#1f2c28', muted: '#6b7280', surface: '#f6f8f7', border: '#e5e7eb',
    quoteBg: '#eef6f1', quoteText: '#52615a', quoteBorder: '#79a691', codeBg: '#f1f6f3', codeText: '#29463a', tableHead: '#eef6f1',
    bodySize: 16, lineHeight: 1.8, h1Size: 25, h2Size: 20, h3Size: 17, captionSize: 13, paragraph: 16, section: 32, image: 20, imageRadius: 4,
  },
  'editorial-green': {
    id: 'editorial-green', name: '编辑绿', version: 2, primary: '#2f8a5e', primaryDark: '#205d41', accent: '#88b998',
    text: '#26372c', heading: '#21372a', muted: '#6e7d72', surface: '#f4f8f4', border: '#dbe8dc',
    quoteBg: '#edf7ef', quoteText: '#395944', quoteBorder: '#88b998', codeBg: '#eef6ef', codeText: '#2d5940', tableHead: '#edf7ef',
    bodySize: 17, lineHeight: 1.95, h1Size: 28, h2Size: 22, h3Size: 18, captionSize: 13, paragraph: 21, section: 40, image: 20, imageRadius: 6,
  },
  'tech-blue': {
    id: 'tech-blue', name: '科技蓝', version: 2, primary: '#2f6f9d', primaryDark: '#255675', accent: '#8fb7d1',
    text: '#26333f', heading: '#233747', muted: '#71808a', surface: '#f3f7fa', border: '#d9e5ec',
    quoteBg: '#edf4f9', quoteText: '#36566c', quoteBorder: '#8fb7d1', codeBg: '#eef3f7', codeText: '#2b526c', tableHead: '#edf4f9',
    bodySize: 16, lineHeight: 1.7, h1Size: 26, h2Size: 19, h3Size: 16, captionSize: 13, paragraph: 13, section: 26, image: 20, imageRadius: 4,
  },
};

let themeRecords = new Map();
let currentArticleId = null;
let articleList = [];
let serverPersistenceAvailable = false;
let localDraftId = null;
const LOCAL_ARTICLES = STORAGE_KEY + ':drafts';

function guestMode() {
  return authState.enabled && !authState.authenticated;
}

function localArticles() {
  try {
    const records = JSON.parse(localStorage.getItem(LOCAL_ARTICLES) || '[]');
    return records.filter(item => /^local-[a-f0-9-]+$/.test(item.id));
  } catch {
    return [];
  }
}

function archiveGuestDraft() {
  if (markdownValue() === DEFAULT_MARKDOWN && !currentArticleId && !documentTitle.value) return true;
  const draft = {
    id: localDraftId || 'local-' + Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16)).join('-'),
    title: documentTitle.value.trim() || currentRender.title,
    markdown: markdownValue(),
    themeId: themeSelect.value,
    updatedAt: new Date().toISOString(),
  };
  try {
    const records = [draft, ...localArticles().filter(item => item.id !== draft.id)];
    localStorage.setItem(LOCAL_ARTICLES, JSON.stringify(records));
    return true;
  } catch {
    showArticleError('浏览器空间不足，请先导出文章。');
    return false;
  }
}
let pendingThemeId = null;

function toRuntimeTheme(theme = {}) {
  const colors = theme.colors || {};
  const typography = theme.typography || {};
  const spacing = theme.spacing || {};
  const components = theme.components || {};
  return {
    id: theme.id,
    name: theme.name || '自定义主题',
    version: theme.version || 1,
    ...colors,
    ...typography,
    ...spacing,
    imageRadius: Number(components.image?.borderRadius ?? theme.imageRadius ?? 4),
    heading2Style: components.heading2?.style || 'left-border',
    heading2BorderWidth: Number(components.heading2?.borderWidth ?? 4),
    quoteStyle: components.quote?.style || 'soft-background',
  };
}

function normalizeThemeId(themeId = 'clear-reading') {
  const normalized = THEME_ALIASES[themeId] || themeId;
  return THEMES[normalized] ? normalized : 'clear-reading';
}

function getTheme(themeId = themeSelect?.value) {
  return THEMES[normalizeThemeId(themeId)];
}

function applyTheme(themeId = themeSelect?.value) {
  const id = normalizeThemeId(themeId);
  const theme = THEMES[id];
  if (themeSelect && themeSelect.value !== id) themeSelect.value = id;
  if (preview) {
    preview.dataset.theme = id;
    const colorTokens = ['primary', 'primaryDark', 'accent', 'text', 'heading', 'muted', 'surface', 'border', 'quoteBg', 'quoteText', 'quoteBorder', 'codeBg', 'codeText', 'tableHead'];
    for (const token of colorTokens) {
      if (theme?.[token]) preview.style.setProperty(`--theme-${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, theme[token]);
    }
    const sizeTokens = ['bodySize', 'lineHeight', 'h1Size', 'h2Size', 'h3Size', 'captionSize', 'paragraph', 'section', 'image'];
    for (const token of sizeTokens) {
      if (theme?.[token] !== undefined) preview.style.setProperty(`--theme-${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, `${theme[token]}${token === 'lineHeight' ? '' : 'px'}`);
    }
    if (theme?.imageRadius !== undefined) preview.style.setProperty('--theme-image-radius', `${theme.imageRadius}px`);
    if (theme?.heading2BorderWidth !== undefined) preview.style.setProperty('--theme-heading2-border-width', `${theme.heading2BorderWidth}px`);
  }
  const label = $('#theme-select-label');
  if (label) {
    label.textContent = theme.name;
    label.style.setProperty('--swatch', theme.primary);
  }
  return theme;
}

const $ = (selector) => document.querySelector(selector);
const input = $('#markdown-input');
const editorSurface = $('.editor-surface');
const documentTitle = $('#document-title');
const preview = $('#wechat-preview');
const previewFrame = $('#preview-frame');
const canvasStage = $('#canvas-stage');
const phoneContent = previewFrame.querySelector('.device-content');
const canvasPanel = $('#canvas-panel');
const editorWorkbench = $('.editor-workbench');
const saveStatus = $('#save-status');
const syncStatus = $('#sync-status');
const wordCount = $('#word-count');
const readTime = $('#read-time');
const themeSelect = $('#theme-select');
const toast = $('#toast');
const syncAction = $('#sync-action');
let saveTimer;
let toastTimer;
let syncTimer;
let currentRender = renderMarkdown('');
let historyStack = [];
let historyIndex = -1;
let selectedIndex = null;
let selectedElement = null;
let restoringHistory = false;
let previewZoom = 100;
let syncingPaneScroll = false;
let readingPosition = 0;

function markdownValue() {
  return input.value;
}

function setMarkdownValue(value) {
  const next = String(value ?? '');
  input.value = next;
}

function markdownSelection() {
  return { start: input.selectionStart, end: input.selectionEnd };
}

function replaceMarkdownSelection({ replacement, start, end }) {
  input.setRangeText(replacement, start, end, 'select');
}

function focusMarkdownInput() {
  input.focus({ preventScroll: true });
}

function markdownScrollElement() {
  return input;
}
let runtimeConfig = {
  settings: { defaultAuthor: 'Leila', defaultTheme: 'clear-reading', defaultThumbMediaId: '', autoSync: false, syncDelayMs: 30000, syncPaused: false },
  credentials: { appId: '', secretConfigured: false },
};
let wechatBinding = normalizeBinding();
let authFeatures = {};
let egressIp = '';
let ipFromWechat = false;
let returnToWechatSettings = false;
let authState = { enabled: true, authenticated: false, username: '' };
let workspaceId = '';
let storage = localStorage;
let storageKey = STORAGE_KEY + ':guest';
let sessionChanging = false;

function selectStorage() {
  storage = workspaceId ? sessionStorage : localStorage;
  storageKey = authState.enabled ? STORAGE_KEY + ':' + (workspaceId || 'guest') : STORAGE_KEY;
}

function getState() {
  try {
    const current = JSON.parse(storage.getItem(storageKey) || 'null');
    if (current || !authState.enabled) return current;
    const legacy = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!legacy) return null;
    // Legacy server drafts belong to the original fixed account.
    const linked = Boolean(legacy.articleId || legacy.wechat?.mediaId || legacy.wechat?.cover?.mediaId);
    if ((linked && workspaceId === 'owner') || (!linked && !workspaceId)) {
      storage.setItem(storageKey, JSON.stringify(legacy));
      localStorage.removeItem(STORAGE_KEY);
      return legacy;
    }
    return null;
  } catch {
    return null;
  }
}

function readAppSecretInput() {
  const field = $('#settings-app-secret');
  if (!field || field.dataset.masked === 'true' || field.value === MASKED_APP_SECRET) return '';
  return field.value.trim();
}

function updateAppSecretField({ force = false } = {}) {
  const field = $('#settings-app-secret');
  if (!field) return;
  const configured = Boolean(runtimeConfig.credentials?.secretConfigured);
  const hasUnmaskedValue = field.value.trim() && field.value !== MASKED_APP_SECRET && field.dataset.masked !== 'true';
  if (configured && (force || !hasUnmaskedValue)) {
    field.dataset.masked = 'true';
    field.value = MASKED_APP_SECRET;
    field.placeholder = '已配置；输入新密钥可替换';
    return;
  }
  if (!configured && !hasUnmaskedValue) field.value = '';
  field.dataset.masked = hasUnmaskedValue ? 'false' : 'true';
  field.placeholder = configured ? '已配置；输入新密钥可替换' : '保存时提交，页面不会回显';
}

async function apiFetch(path, options = {}) {
  const { allowOkFalse = false, ...fetchOptions } = options;
  const headers = { 'content-type': 'application/json', ...fetchOptions.headers };
  if (workspaceId) headers['x-editor-workspace'] = workspaceId;
  const response = await fetch(path, { ...fetchOptions, headers });
  const body = await response.json().catch(() => ({}));
  if (workspaceId && !sessionChanging && (body.code === 'AUTH_REQUIRED' || body.code === 'SESSION_CHANGED')) {
    setState();
    sessionChanging = true;
    location.reload();
  }
  if (!response.ok || (!allowOkFalse && body.ok === false)) {
    const error = new Error(body.message || `本地 API 请求失败（${response.status}）`);
    error.code = body.code || response.status;
    if (error.code === 40164 && body.egressIp) {
      egressIp = body.egressIp;
      ipFromWechat = true;
      renderWechatIp();
    }
    throw error;
  }
  return body;
}

function updateAuthUi() {
  const label = $('#auth-mode-label');
  const loginButton = document.querySelector('[data-action="login"]');
  const logoutButton = document.querySelector('[data-action="logout"]');
  if (!label) return;
  if (!authState.enabled) {
    label.textContent = '本机模式 · 无需登录';
  } else if (authState.authenticated) {
    label.textContent = `已登录 · ${authState.username || '云端'}`;
  } else {
    label.textContent = '访客模式';
  }
  if (loginButton) loginButton.hidden = !authState.enabled || authState.authenticated;
  $('#account-button').hidden = !authState.enabled || !authState.authenticated;
  if (logoutButton) logoutButton.hidden = !authState.enabled || !authState.authenticated;
}

async function loadAuthSession() {
  try {
    const health = await apiFetch('/api/health');
    if (!ipFromWechat) egressIp = health.wechatEgressIp || '';
    renderWechatIp();
    const session = await apiFetch('/api/auth/session');
    authFeatures = await apiFetch('/api/auth/features').catch(() => ({}));
    workspaceId = session.workspaceId || '';
    authState = { enabled: Boolean(health.authEnabled), authenticated: Boolean(session.authenticated), username: session.username || '' };
  } catch {
    authState = { enabled: true, authenticated: false, username: '' };
  }
  selectStorage();
  updateAuthUi();
  return authState;
}

let emailMode = false;
let resendAt = 0;
let sendingCode = false;
let resendTimer;

function refreshCodeButton() {
  clearTimeout(resendTimer);
  const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
  const button = $('#send-login-code');
  button.disabled = sendingCode || remaining > 0;
  button.textContent = sendingCode ? '发送中…' : remaining ? remaining + ' 秒后重发' : '发送验证码';
  if (remaining) resendTimer = setTimeout(refreshCodeButton, 1000);
}

function selectLoginMode(email) {
  emailMode = Boolean(email && authFeatures.emailLogin);
  $('#login-methods').hidden = !authFeatures.emailLogin;
  $('#username-label').firstChild.textContent = authFeatures.emailReset ? '用户名或邮箱' : '用户名';
  $('#login-by-email').setAttribute('aria-pressed', String(emailMode));
  $('#login-by-password').setAttribute('aria-pressed', String(!emailMode));
  $('#email-address-label').hidden = $('#login-email').disabled = !emailMode;
  $('#email-code-label').hidden = $('#login-code').disabled = !emailMode;
  $('#username-label').hidden = $('#auth-username').disabled = emailMode;
  $('#password-label').hidden = $('#auth-password').disabled = emailMode;
  $('#auth-login-error').hidden = true;
  $('[data-action="open-register"]').hidden = emailMode || !authFeatures.registration;
  $('#forgot-password').hidden = emailMode || (!authFeatures.fixed && !authFeatures.emailReset);
  $('#account-hint').textContent = emailMode
    ? '首次验证后自动创建账号。每个账号独立保存文章和公众号配置。'
    : authFeatures.registration ? '可使用已有账号登录或注册邮箱账号。' : '请输入已有编辑器账号的用户名和密码。';
  $(emailMode ? '#login-email' : '#auth-username').focus();
}

function openLoginDialog() {
  $('#auth-password').value = '';
  $('#auth-password').type = 'password';
  $('#auth-password-toggle').textContent = '显示';
  $('#login-code').value = '';
  $('#login-dialog').showModal();
  selectLoginMode(authFeatures.emailLogin);
  refreshCodeButton();
}

$('#login-by-email').onclick = () => selectLoginMode(true);
$('#login-by-password').onclick = () => selectLoginMode(false);
$('#login-email').oninput = () => {
  $('#login-code').value = '';
  $('#auth-login-error').hidden = true;
  $('#account-hint').textContent = '首次验证后自动创建账号。';
};
$('#send-login-code').onclick = async () => {
  const field = $('#login-email');
  if (!field.reportValidity() || sendingCode || resendAt > Date.now()) return;
  const email = field.value.trim();
  sendingCode = true;
  refreshCodeButton();
  $('#auth-login-error').hidden = true;
  try {
    await apiFetch('/api/auth/email/request', { method: 'POST', body: JSON.stringify({ email }) });
    resendAt = Date.now() + 60000;
    if (emailMode && field.value.trim() === email && $('#login-dialog').open) {
      $('#account-hint').textContent = '验证码已发到你的邮箱，10 分钟内有效。首次验证后自动创建账号。';
      $('#login-code').focus();
    }
  } catch (error) {
    $('#auth-login-error').textContent = error.message;
    $('#auth-login-error').hidden = false;
  } finally {
    sendingCode = false;
    refreshCodeButton();
  }
};

function closeLoginDialog() {
  $('#login-dialog')?.close();
}

function openPasswordDialog(reset) {
  closeLoginDialog();
  const form = $('#password-form');
  form.reset();
  form.dataset.mode = reset ? 'reset' : 'password';
  $('#password-heading').textContent = reset ? '找回密码' : '修改密码';
  $('#password-user').value = reset ? $('#auth-username').value : authState.username;
  $('#password-user').readOnly = !reset;
  $('#email-recovery').hidden = !reset || !authFeatures.emailReset;
  $('#proof-label').textContent = reset ? '一次性恢复码' : '当前密码';
  if (reset && authFeatures.emailReset) $('#proof-label').textContent = '一次性恢复码或邮箱验证码';
  $('#password-proof').autocomplete = reset ? 'one-time-code' : 'current-password';
  $('#password-feedback').textContent = '';
  $('#password-guidance').textContent = reset
    ? '管理员可使用服务器生成的一次性恢复码，10 分钟内有效。成员忘记密码请联系管理员。'
    : '管理员密码至少 16 位，成员密码至少 12 位。修改后所有设备需重新登录。';
  if (reset && workspaceId && workspaceId !== 'owner') {
    $('#password-heading').textContent = '设置或修改密码';
    $('#password-user').value = authState.username;
    $('#password-user').readOnly = true;
    $('#proof-label').textContent = '邮箱验证码';
    $('#password-guidance').textContent = '验证邮箱后可设置至少 12 位的密码。设置后仍可使用验证码登录。';
  }
  $('#password-dialog').showModal();
  if (!reset && workspaceId === 'owner') {
    apiFetch('/api/auth/accounts').then(({ active, pending }) => {
      if (form.dataset.mode === 'password') $('#password-guidance').textContent += ' 普通账号已激活 ' + active + ' 个，待验证 ' + pending + ' 个。';
    }).catch(() => {});
  }
}

$('#forgot-password').onclick = () => openPasswordDialog(true);
$('#account-button').onclick = () => openPasswordDialog(Boolean(authFeatures.emailReset && authState.username.includes('@') && workspaceId !== 'owner'));
$('#password-cancel').onclick = () => $('#password-dialog').close();
$('#password-dialog').onclose = () => $('#password-form').reset();
$('#email-recovery').onclick = async () => {
  const feedback = $('#password-feedback');
  try {
    const email = $('#password-user').value.trim();
    if (!email.includes('@')) throw new Error('请先输入注册邮箱。');
    await apiFetch('/api/auth/reset/request', { method: 'POST', body: JSON.stringify({ email }) });
    feedback.textContent = '如邮箱已激活，请查收验证码。';
  } catch (error) {
    feedback.textContent = error.message;
  }
};
$('#password-form').onsubmit = async (event) => {
  event.preventDefault();
  const mode = event.currentTarget.dataset.mode;
  const username = $('#password-user').value.trim();
  const newPassword = $('#password-new').value;
  const proof = $('#password-proof').value;
  const feedback = $('#password-feedback');
  try {
    if (newPassword !== $('#password-repeat').value) throw new Error('两次输入的新密码不一致。');
    const body = mode === 'reset' ? { username, code: proof, newPassword } : { currentPassword: proof, newPassword };
    await apiFetch('/api/auth/' + mode, { method: 'POST', body: JSON.stringify(body) });
    $('#password-dialog').close();
    reloadWorkspace('password');
  } catch (error) {
    feedback.textContent = error.message;
  }
};

function openRegisterDialog() {
  closeLoginDialog();
  const dialog = $('#register-dialog');
  if (!dialog) return;
  $('#auth-register-error').hidden = true;
  $('#auth-register-code-label').hidden = true;
  $('#auth-register-verify').hidden = true;
  $('#auth-register-request').hidden = false;
  $('#auth-register-status').textContent = '验证码只保存哈希，密码使用 scrypt 保存；页面不会显示密码。';
  dialog.showModal();
  $('#auth-register-email').focus();
}

function closeRegisterDialog() {
  $('#register-dialog')?.close();
}

async function requestRegistrationCode() {
  const errorBox = $('#auth-register-error');
  const button = $('#auth-register-request');
  errorBox.hidden = true;
  button.disabled = true;
  try {
    await apiFetch('/api/auth/register/request', {
      method: 'POST',
      body: JSON.stringify({ email: $('#auth-register-email').value.trim(), password: $('#auth-register-password').value }),
    });
    $('#auth-register-code-label').hidden = false;
    $('#auth-register-verify').hidden = false;
    button.hidden = true;
    $('#auth-register-status').textContent = '验证码已发送到邮箱，10 分钟内有效。';
    $('#auth-register-code').focus();
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    button.disabled = false;
  }
}

async function verifyRegistration() {
  const errorBox = $('#auth-register-error');
  const button = $('#auth-register-verify');
  errorBox.hidden = true;
  button.disabled = true;
  try {
    await apiFetch('/api/auth/register/verify', {
      method: 'POST',
      body: JSON.stringify({ email: $('#auth-register-email').value.trim(), code: $('#auth-register-code').value.trim() }),
    });
    const email = $('#auth-register-email').value.trim();
    closeRegisterDialog();
    openLoginDialog();
    selectLoginMode(false);
    $('#auth-username').value = email;
    showToast('注册完成，请使用邮箱和密码登录');
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    button.disabled = false;
  }
}

function requireAuthenticated(message = '登录后才能使用云端功能。') {
  if (!authState.enabled || authState.authenticated) return true;
  openLoginDialog();
  showToast(message);
  return false;
}

async function submitLogin(event) {
  event.preventDefault();
  const submit = $('#auth-login-submit');
  const errorBox = $('#auth-login-error');
  submit.disabled = true;
  errorBox.hidden = true;
  try {
    const path = emailMode ? '/api/auth/email/verify' : '/api/auth/login';
    const body = emailMode
      ? { email: $('#login-email').value.trim(), code: $('#login-code').value.trim() }
      : { username: $('#auth-username').value.trim(), password: $('#auth-password').value };
    await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
    reloadWorkspace(returnToWechatSettings ? 'wechat' : 'login');
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    submit.disabled = false;
  }
}

const sessionChanges = typeof BroadcastChannel === 'function' ? new BroadcastChannel('editor-session') : null;
function reloadWorkspace(action) {
  if (sessionChanging) return;
  sessionChanging = true;
  cancelArticleTimers();
  setState();
  try {
    if (workspaceId && (action === 'logout' || action === 'password')) storage.removeItem(storageKey);
    if (action) sessionStorage.setItem('editor-after-login', action);
  } catch { /* The server session is authoritative. */ }
  if (action) sessionChanges?.postMessage('changed');
  location.reload();
}
if (sessionChanges) sessionChanges.onmessage = () => reloadWorkspace();

async function logout() {
  try {
    if (!hasBlankDraft() && saveStatus.classList.contains('saving')) {
      cancelArticleTimers();
      if (!await persistCurrentArticle()) {
        showToast('保存失败，请先导出文章后再退出');
        return;
      }
    }
    await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    reloadWorkspace('logout');
  } catch (error) {
    showToast(error.message || '退出失败，请稍后重试');
  }
}

function themeRecordPayload(record) {
  if (!record) return null;
  const { source, readOnly, ...theme } = record;
  return theme;
}

function populateThemeOptions() {
  const selects = [themeSelect, $('#settings-default-theme'), $('#theme-editor-select')].filter(Boolean);
  const records = [...themeRecords.values()];
  for (const select of selects) {
    const previous = select.value;
    select.replaceChildren();
    for (const record of records) {
      const option = document.createElement('option');
      option.value = record.id;
      option.textContent = `${record.name}${record.source === 'custom' ? ` · v${record.version}` : ''}`;
      select.append(option);
    }
    if (records.some((record) => record.id === previous)) select.value = previous;
  }
}

function updateImageStatus(result) {
  const status = $('#image-status');
  if (!status) return;
  if (!result?.uniqueCount) {
    const sources = Array.from(preview.querySelectorAll('img[src]'), image => image.getAttribute('src'));
    status.textContent = `图片 ${new Set(sources).size} · 未检查`;
    status.className = 'image-status';
    return;
  }
  const suffix = result.invalidCount ? ` · ${result.invalidCount} 项需处理` : ' · 可同步';
  status.textContent = `图片 ${result.uniqueCount} · ${result.readyCount} 可用${suffix}`;
  status.className = `image-status${result.invalidCount ? ' has-error' : ' is-ready'}`;
}

async function loadThemes() {
  try {
    const result = await apiFetch('/api/themes');
    const records = result.themes || [];
    themeRecords = new Map(records.map((record) => [record.id, record]));
    const runtimeThemes = {};
    for (const record of records) runtimeThemes[record.id] = toRuntimeTheme(record);
    if (Object.keys(runtimeThemes).length) THEMES = runtimeThemes;
    populateThemeOptions();
    applyTheme(normalizeThemeId(pendingThemeId || themeSelect.value || runtimeConfig.settings.defaultTheme));
    pendingThemeId = null;
    render();
    populateThemeEditor();
  } catch {
    const fallback = Object.values(THEMES).map((theme) => ({ ...theme, source: 'builtin', readOnly: true, colors: Object.fromEntries(['primary', 'primaryDark', 'accent', 'text', 'heading', 'muted', 'surface', 'border', 'quoteBg', 'quoteText', 'quoteBorder', 'codeBg', 'codeText', 'tableHead'].map((key) => [key, theme[key]])), typography: Object.fromEntries(['bodySize', 'lineHeight', 'h1Size', 'h2Size', 'h3Size', 'captionSize'].map((key) => [key, theme[key]])), spacing: Object.fromEntries(['paragraph', 'section', 'image'].map((key) => [key, theme[key]])), components: { image: { borderRadius: theme.imageRadius }, heading2: { borderWidth: 4, style: 'left-border' }, quote: { style: 'soft-background' } } }));
    themeRecords = new Map(fallback.map((record) => [record.id, record]));
    populateThemeOptions();
  }
}

function currentThemeRecord() {
  const id = $('#theme-editor-select')?.value || themeSelect.value;
  return themeRecords.get(id) || null;
}

function populateThemeEditor(record = currentThemeRecord()) {
  if (!record) return;
  $('#theme-editor-select').value = record.id;
  $('#theme-editor-name').value = record.name;
  const runtime = toRuntimeTheme(record);
  $('#theme-editor-primary').value = runtime.primary;
  $('#theme-editor-primary-value').value = runtime.primary;
  $('#theme-editor-text').value = runtime.text;
  $('#theme-editor-text-value').value = runtime.text;
  $('#theme-editor-body-size').value = String(runtime.bodySize);
  $('#theme-editor-line-height').value = String(runtime.lineHeight);
  $('#theme-json').value = JSON.stringify(themeRecordPayload(record), null, 2);
  $('#theme-editor-status').textContent = `${record.readOnly ? '内置只读' : `自定义 · v${record.version}`}`;
  updateThemeLivePreview(runtime);
}

function themePayloadFromEditor() {
  let payload;
  try {
    payload = JSON.parse($('#theme-json').value || '{}');
  } catch {
    throw new Error('主题 JSON 格式不正确，请检查逗号和引号。');
  }
  payload = { ...payload };
  delete payload.source;
  delete payload.readOnly;
  delete payload.version;
  payload.name = $('#theme-editor-name').value.trim() || '自定义主题';
  payload.colors = { ...(payload.colors || {}), primary: $('#theme-editor-primary-value').value.trim(), text: $('#theme-editor-text-value').value.trim() };
  payload.typography = { ...(payload.typography || {}), bodySize: Number($('#theme-editor-body-size').value), lineHeight: Number($('#theme-editor-line-height').value) };
  return payload;
}

async function saveThemeEditor({ copy = false } = {}) {
  if (!requireAuthenticated('登录后才能保存自定义主题。')) return;
  const current = currentThemeRecord();
  if (!current) throw new Error('尚未选择主题。');
  const payload = themePayloadFromEditor();
  if (copy || current.readOnly) {
    payload.id = undefined;
    payload.name = copy ? `${payload.name} · 副本` : `${payload.name} · 自定义`;
    delete payload.id;
  }
  const result = copy || current.readOnly
    ? await apiFetch('/api/themes', { method: 'POST', body: JSON.stringify({ theme: payload }) })
    : await apiFetch(`/api/themes/${encodeURIComponent(current.id)}`, { method: 'PUT', body: JSON.stringify({ theme: payload }) });
  const record = result.theme;
  themeRecords.set(record.id, record);
  THEMES[record.id] = toRuntimeTheme(record);
  populateThemeOptions();
  $('#theme-editor-select').value = record.id;
  themeSelect.value = record.id;
  render();
  scheduleSave();
  populateThemeEditor(record);
  setState();
  showToast(`主题已保存：${record.name} · v${record.version}`);
}

function updateThemeLivePreview(runtime = getTheme()) {
  const live = $('#theme-live-preview');
  if (!live || !runtime) return;
  live.style.setProperty('--theme-preview-primary', runtime.primary);
  live.style.setProperty('--theme-preview-text', runtime.text);
  live.innerHTML = `<strong style="color:${runtime.heading}">主题预览</strong><p style="color:${runtime.text};font-size:${runtime.bodySize}px;line-height:${runtime.lineHeight}">正文、引用和标题会按当前 JSON 即时渲染。</p><blockquote style="border-left-color:${runtime.quoteBorder};background:${runtime.quoteBg};color:${runtime.quoteText}">这是一个安全的公众号阅读样式。</blockquote>`;
}

async function loadRuntimeConfig() {
  try {
    runtimeConfig = await apiFetch('/api/config');
    updateSyncAction();
  } catch (error) {
    syncStatus.textContent = error.code === 'AUTH_REQUIRED' ? '访客模式 · 可复制' : '本地服务未连接';
  }
  return runtimeConfig;
}

function setState() {
  try {
    storage.setItem(
      storageKey,
      JSON.stringify({ articleId: currentArticleId, localDraftId, title: hasBlankDraft() ? '' : documentTitle?.value.trim() || currentRender.title, markdown: markdownValue(), theme: normalizeThemeId(themeSelect.value), width: previewFrame.dataset.previewWidth, savedAt: Date.now(), settingsSavedAt: storage.getItem(`${storageKey}:settingsSavedAt`) || '', wechat: wechatBinding }),
    );
    return true;
  } catch {
    saveStatus.textContent = '本机缓存保存失败';
    return false;
  }
}

let articleEpoch = 0;
let editVersion = 0;
let saveQueue = Promise.resolve();
let navigation = 0;

function cancelArticleTimers() {
  clearTimeout(saveTimer);
  clearTimeout(syncTimer);
  saveStatus.classList.remove('saving');
}

function beginArticle(id) {
  cancelArticleTimers();
  articleEpoch++;
  navigation++;
  currentArticleId = id;
  localDraftId = null;
  verifiedDraft = null;
  historyStack = [];
  historyIndex = -1;
  saveStatus.textContent = id ? '本机与文件已保存' : '本机已保存';
}

function persistCurrentArticle() {
  const epoch = articleEpoch;
  const version = editVersion;
  const body = JSON.stringify({
    title: documentTitle?.value.trim() || currentRender.title || '未命名文章',
    markdown: markdownValue(),
    themeId: normalizeThemeId(themeSelect.value),
    themeVersion: Number(getTheme(themeSelect.value)?.version || 1),
    wechat: wechatBinding,
  });
  // Resolve the ID inside the queue so concurrent first saves share one POST.
  saveQueue = saveQueue.then(async () => {
    if (epoch !== articleEpoch) return null;
    if (guestMode()) {
      if (setState()) saveStatus.textContent = '已存本机 · 访客草稿';
      return null;
    }
    const id = currentArticleId;
    try {
      const url = id ? '/api/articles/' + encodeURIComponent(id) : '/api/articles';
      const { article } = await apiFetch(url, { method: id ? 'PUT' : 'POST', body });
      if (epoch !== articleEpoch || (id && article.id !== id)) return null;
      currentArticleId = article.id;
      serverPersistenceAvailable = true;
      articleList = [article, ...articleList.filter(item => item.id !== article.id)];
      if (!id) setState();
      if (version === editVersion) saveStatus.textContent = '本机与文件已保存';
      return article;
    } catch (error) {
      if (epoch === articleEpoch && version === editVersion) {
        serverPersistenceAvailable = false;
        if (setState()) {
          if (guestMode()) saveStatus.textContent = '已存本机 · 请重新登录';
          else if (error.code === 'ARTICLE_NOT_FOUND') saveStatus.textContent = '已存本机 · 原文章不存在';
          else saveStatus.textContent = '已存本机 · 服务端保存失败';
        }
      }
      return null;
    }
  });
  return saveQueue;
}

function formatArticleTime(value) {
  if (!value) return '刚刚';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '刚刚';
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

function renderArticleList(filter = '') {
  const list = $('#article-list');
  if (!list) return;
  const query = filter.trim().toLowerCase();
  const visible = articleList.filter((article) => !query || article.title.toLowerCase().includes(query));
  if (!visible.length) {
    list.innerHTML = `<div class="article-list-empty">${query ? '没有匹配的文章' : '还没有本机文章'}</div>`;
    return;
  }
  list.innerHTML = visible.map((article) => {
    const status = articleStatus(article.id === currentArticleId ? wechatBinding : normalizeBinding(article.wechat));
    return `<div class="article-list-item${article.id === currentArticleId ? ' active' : ''}"><button type="button" class="article-list-item-main article-list-main" data-article-id="${article.id}"><strong>${escapeHtml(article.title || '未命名文章')}</strong><small>${formatArticleTime(article.updatedAt)} · ${status}</small></button><button type="button" class="article-list-delete" data-action="delete-article" data-article-id="${article.id}" title="删除文章" aria-label="删除文章：${escapeHtml(article.title || '未命名文章')}">删除</button><span class="article-list-arrow" aria-hidden="true">›</span></div>`;
  }).join('');
  list.querySelectorAll('[data-article-id]').forEach((button) => button.addEventListener('click', (event) => {
    if (button.dataset.action === 'delete-article') {
      event.stopPropagation();
      deleteArticleById(button.dataset.articleId);
      return;
    }
    selectArticle(button.dataset.articleId);
  }));
}

function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function applyArticleRecord(article, { preserveLocalIfNewer = false } = {}) {
  if (!article) return false;
  const local = getState();
  const useLocal = preserveLocalIfNewer && local?.articleId === article.id &&
    typeof local.markdown === 'string' && Number(local.savedAt) > Date.parse(article.updatedAt);
  beginArticle(article.id);
  documentTitle.value = useLocal ? (local.title || '') : (article.title || '');
  setMarkdownValue(normalizeLegacyMultilineFormatting(useLocal ? local.markdown || '' : article.markdown || ''));
  themeSelect.value = normalizeThemeId(useLocal ? local.theme || article.themeId : article.themeId);
  wechatBinding = normalizeBinding(article.wechat);
  if (useLocal) {
    if (local.wechat?.cover && local.wechat.mediaId === wechatBinding.mediaId) wechatBinding.cover = local.wechat.cover;
    if (local.markdown !== article.markdown || local.title !== article.title || local.theme !== article.themeId) {
      markArticleEdited();
    }
  }
  applyTheme(themeSelect.value);
  captureHistory();
  render();
  updateSyncAction();
  renderArticleList($('#article-search')?.value || '');
  return useLocal && (local.markdown !== article.markdown || local.title !== article.title ||
    local.theme !== article.themeId || JSON.stringify(wechatBinding.cover) !== JSON.stringify(article.wechat?.cover));
}

function isReviewArticle(record) {
  return normalizeBinding(record?.wechat).status === 'reviewing';
}

function hasBlankDraft() {
  return !currentArticleId && !markdownValue().trim() && !documentTitle.value.trim() && !wechatBinding.cover;
}

async function loadArticleWorkspace({ initial = false } = {}) {
  if (guestMode()) {
    articleList = localArticles();
    if (!hasBlankDraft()) saveStatus.textContent = '本机编辑';
    renderArticleList();
    return;
  }
  const request = ++navigation;
  const version = editVersion;
  const stored = getState();
  try {
    const result = await apiFetch('/api/articles');
    if (request !== navigation) return;
    articleList = result.articles || [];
    serverPersistenceAvailable = true;
    if (version !== editVersion || (initial && editVersion > 0)) {
      renderArticleList();
      return;
    }
    const preferred = articleList.find((article) => article.id === stored?.articleId) || articleList[0];
    if (stored && !stored.articleId && !currentArticleId && typeof stored.markdown === 'string' && !isReviewArticle(stored)) {
      if (hasBlankDraft()) startBlankArticle();
      else if (markdownValue() !== DEFAULT_MARKDOWN || documentTitle.value) await persistCurrentArticle();
    } else if (isReviewArticle(preferred) || (!preferred && isReviewArticle(stored))) {
      startBlankArticle();
    } else if (preferred) {
      const restoredLocalVersion = applyArticleRecord(preferred, { preserveLocalIfNewer: true });
      if (restoredLocalVersion) {
        const saved = await persistCurrentArticle();
        if (saved) showToast('已将本机恢复版本写回文章文件');
      }
    } else {
      beginArticle(null);
      wechatBinding = normalizeBinding();
      updateSyncAction();
      if (stored?.articleId && !hasBlankDraft()) saveStatus.textContent = '已从本机恢复';
    }
    renderArticleList();
  } catch {
    serverPersistenceAvailable = false;
    updateSyncAction();
    renderArticleList();
  }
}

function showArticleError(message) {
  if (!$('#articles-dialog').open) return showToast(message);
  const notice = $('#articles-notice');
  notice.textContent = message;
  notice.hidden = false;
}

function openArticlesDialog() {
  const notice = $('#articles-notice');
  notice.hidden = !guestMode() && serverPersistenceAvailable;
  notice.textContent = guestMode() ? '访客草稿保存在当前浏览器，登录后可查看账号文章。' : '文章列表加载失败，请检查网络后刷新。';
  if (guestMode()) {
    if (localDraftId && !archiveGuestDraft()) return;
    articleList = localArticles();
  }
  $('#article-search').value = '';
  renderArticleList($('#article-search')?.value || '');
  $('#articles-dialog')?.showModal();
}

async function prepareArticleChange() {
  if (syncing) {
    showToast('正在同步，请稍后切换文章。');
    return false;
  }
  if (hasBlankDraft()) {
    cancelArticleTimers();
    navigation++;
    return true;
  }
  const request = ++navigation;
  const version = editVersion;
  cancelArticleTimers();
  setState();
  if (guestMode()) return archiveGuestDraft();
  await saveQueue;
  if (request !== navigation || version !== editVersion || syncing) return false;
  const current = articleList.find(item => item.id === currentArticleId);
  if (current && current.markdown === markdownValue() && current.title === (documentTitle.value.trim() || currentRender.title)
    && current.themeId === themeSelect.value && JSON.stringify(normalizeBinding(current.wechat)) === JSON.stringify(wechatBinding)) {
    return true;
  }
  if (!currentArticleId && markdownValue() === DEFAULT_MARKDOWN && !documentTitle.value) return true;
  const saved = await persistCurrentArticle();
  if (request !== navigation || version !== editVersion || syncing) return false;
  if (!saved) {
    showArticleError(guestMode() ? '登录已过期，请重新登录或再次点击新建以保留本机副本。' : '文章保存失败，请检查网络后重试。');
    return false;
  }
  return true;
}

async function selectArticle(articleId) {
  if (!articleId || articleId === currentArticleId || articleId === localDraftId) {
    $('#articles-dialog')?.close();
    return;
  }
  if (!await prepareArticleChange()) return;
  const request = navigation;
  const version = editVersion;
  try {
    const local = guestMode();
    const result = local ? { article: localArticles().find(item => item.id === articleId) }
      : await apiFetch(`/api/articles/${encodeURIComponent(articleId)}`);
    if (!result.article) throw new Error('文章不存在，请刷新后重试。');
    if (request !== navigation || version !== editVersion || syncing) return;
    applyArticleRecord(local ? { ...result.article, id: null } : result.article);
    if (local) localDraftId = articleId;
    setMobileView('edit');
    $('#articles-dialog')?.close();
    setState();
    showToast(`已切换到「${result.article.title}」`);
  } catch (error) {
    showToast(error.message);
  }
}

function startBlankArticle() {
  beginArticle(null);
  documentTitle.value = '';
  setMarkdownValue('');
  wechatBinding = normalizeBinding();
  updateSyncAction();
  pendingThemeId = null;
  themeSelect.value = normalizeThemeId(runtimeConfig.settings.defaultTheme || 'clear-reading');
  render();
  captureHistory();
  saveStatus.textContent = '新文章';
}

async function createNewArticle({ saveCurrent = true } = {}) {
  if (saveCurrent && !await prepareArticleChange()) return;
  startBlankArticle();
  setMobileView('edit');
  setState();
  $('#articles-dialog')?.close();
  showToast('已创建新文章');
}

async function deleteArticleById(articleId) {
  if (!articleId || syncing) return;
  const article = articleList.find((item) => item.id === articleId);
  if (!window.confirm(`确定删除「${article?.title || documentTitle.value || '未命名文章'}」？此操作不可撤销。`)) return;
  if (guestMode()) {
    const remaining = localArticles().filter(item => item.id !== articleId);
    localStorage.setItem(LOCAL_ARTICLES, JSON.stringify(remaining));
    articleList = remaining;
    if (articleId === localDraftId) {
      startBlankArticle();
      setState();
    }
    renderArticleList($('#article-search').value);
    return;
  }
  try {
    if (articleId === currentArticleId) cancelArticleTimers();
    await saveQueue;
    await apiFetch(`/api/articles/${encodeURIComponent(articleId)}`, { method: 'DELETE' });
    articleList = articleList.filter((item) => item.id !== articleId);
    if (articleId !== currentArticleId) {
      renderArticleList($('#article-search')?.value || '');
      showToast('文章已删除');
      return;
    }
    const next = articleList[0];
    if (next) {
      applyArticleRecord(next);
      setState();
    }
    else {
      currentArticleId = null;
      await createNewArticle({ saveCurrent: false });
    }
    renderArticleList();
    showToast('文章已删除');
  } catch (error) {
    showToast(error.message);
  }
}

async function deleteCurrentArticle() {
  return deleteArticleById(currentArticleId);
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 2600);
}

let syncing = false;
let verifiedDraft = null;

function normalizeBinding(binding = {}) {
  if (!binding?.mediaId) {
    return {
      mediaId: null, index: 0, autoSync: false, paused: false, reviewPaused: false,
      cover: binding?.cover, autoSyncOverride: binding?.autoSyncOverride,
      status: binding?.status === 'sync-failed' ? 'sync-failed' : 'local-only',
    };
  }
  const review = binding.reviewPaused ?? (binding.status === 'reviewing');
  return { ...binding, status: review ? 'reviewing' : binding.status === 'reviewing' ? 'synced' : binding.status };
}

function reviewPaused() {
  return Boolean(wechatBinding.mediaId && wechatBinding.status === 'reviewing');
}

function articleStatus(binding) {
  if (binding.status === 'sync-failed') return '同步失败';
  if (!binding.mediaId) return '未同步';
  if (binding.status === 'reviewing') return '审核中 · 本篇已暂停';
  if (binding.status === 'verified') return '微信草稿已核对';
  if (binding.status === 'synced') return '已写入 · 待核对';
  return '待同步';
}

function updateSyncAction() {
  syncStatus.textContent = articleStatus(wechatBinding);
  $('#review-platform-link').hidden = !reviewPaused();
  if (!syncAction) return;
  syncAction.disabled = syncing;
  syncAction.textContent = syncing ? '同步中…' : reviewPaused() ? '审核中 · 恢复同步' : '同步到公众号';
}

function setSettingsSavedAt(timestamp = Date.now()) {
  const formatted = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(timestamp);
  $('#settings-saved-at').textContent = `本机配置 · ${formatted} 已保存`;
  try { storage.setItem(`${storageKey}:settingsSavedAt`, String(timestamp)); } catch { /* local-only UI hint */ }
}

function updateMeta() {
  const count = currentRender.plainText.replace(/\s/g, '').length;
  wordCount.textContent = `${count.toLocaleString('zh-CN')} 字`;
  readTime.textContent = count ? `约 ${Math.ceil(count / 420)} 分钟` : '';
  documentTitle.placeholder = markdownValue().trim() ? currentRender.title : '输入文章标题…';
  $('#draft-title').textContent = documentTitle?.value.trim() || currentRender.title;
}

function captureHistory() {
  if (restoringHistory || historyStack[historyIndex] === markdownValue()) return;
  historyStack = historyStack.slice(0, historyIndex + 1);
  historyStack.push(markdownValue());
  historyIndex = historyStack.length - 1;
  if (historyStack.length > 60) {
    historyStack.shift();
    historyIndex -= 1;
  }
}

function restoreHistory(nextIndex) {
  if (nextIndex < 0 || nextIndex >= historyStack.length) return;
  restoringHistory = true;
  historyIndex = nextIndex;
  setMarkdownValue(historyStack[historyIndex]);
  restoringHistory = false;
  render();
  scheduleSave();
}

function componentInfo(element) {
  const tag = element?.tagName?.toLowerCase();
  if (tag === 'h1' || tag === 'h2' || tag === 'h3') return { name: '标题', icon: 'H', path: `article / ${tag}` };
  if (tag === 'blockquote') return { name: '引用', icon: '“', path: 'article / blockquote' };
  if (tag === 'figure') return { name: '图片', icon: '▧', path: 'article / figure' };
  if (tag === 'hr') return { name: '分割线', icon: '—', path: 'article / hr' };
  return { name: '正文', icon: '¶', path: 'article / p' };
}

function syncInspectorFromElement(element) {
  if (!element) return;
  const info = componentInfo(element);
  $('#inspector-empty').hidden = true;
  $('#inspector-form').hidden = false;
  $('#selected-component-icon').textContent = info.icon;
  $('#selected-component-name').textContent = info.name;
  $('#selected-component-path').textContent = info.path;
  const computed = getComputedStyle(element);
  const size = Number.parseInt(computed.fontSize, 10);
  const color = computed.color || '#252a2e';
  $('#inspector-font-size').value = String([14, 16, 18, 20, 24, 28].includes(size) ? size : (size > 21 ? 24 : 16));
  const align = element.style.textAlign || computed.textAlign || 'left';
  $('#inspector-align').value = ['left', 'center', 'right'].includes(align) ? align : 'left';
  $('#inspector-margin-top').value = String(Number.parseInt(computed.marginTop, 10) || 0);
  $('#inspector-margin-bottom').value = String(Number.parseInt(computed.marginBottom, 10) || 0);
  $('#inspector-line-height').value = String(Number.parseFloat(computed.lineHeight) / size || 1.8).slice(0, 4);
  $('#inspector-color').value = /^#[0-9a-f]{6}$/i.test(color) ? color : '#252a2e';
  $('#inspector-color-value').value = $('#inspector-color').value;
}

function selectComponent(element) {
  if (!element) return;
  if (selectedElement) selectedElement.classList.remove('selected-component');
  selectedElement = element;
  selectedIndex = Number(element.dataset.componentIndex);
  element.classList.add('selected-component');
  $('#component-inspector').hidden = false;
  $('#inspector-context').textContent = '正在编辑当前内容块';
  syncInspectorFromElement(element);
  $('#selection-label').textContent = `${componentInfo(element).name} · 已选中`;
}

function bindPreviewComponents() {
  const article = preview.querySelector('.wechat-article');
  if (!article) return;
  const components = article.querySelectorAll('h1, h2, h3, p, blockquote, figure, hr, ul, ol, table, pre');
  components.forEach((element, index) => {
    element.dataset.componentIndex = String(index);
    element.addEventListener('click', (event) => {
      event.stopPropagation();
      selectComponent(element);
    });
  });
  if (selectedIndex !== null) {
    const next = article.querySelector(`[data-component-index="${selectedIndex}"]`);
    if (next) selectComponent(next);
  }
}

function render() {
  applyTheme(themeSelect.value);
  // Preview, clipboard, HTML export and draft upload share one styled fragment.
  const rendered = renderMarkdown(markdownValue());
  currentRender = { ...rendered, html: inlineWechatHtml(rendered.html, getTheme()) };
  preview.innerHTML = `<article class="wechat-article">${currentRender.html}</article>`;
  preview.classList.toggle('is-empty', !markdownValue().trim());
  updateImageStatus();
  bindPreviewComponents();
  updateMeta();
}

function markArticleEdited() {
  editVersion++;
  clearTimeout(syncTimer);
  verifiedDraft = null;
  if (reviewPaused()) {
    wechatBinding.resumeStatus = 'pending';
  } else {
    wechatBinding.status = wechatBinding.mediaId ? 'pending' : 'local-only';
  }
  updateSyncAction();
}

function scheduleSave() {
  markArticleEdited();
  saveStatus.classList.add('saving');
  saveStatus.textContent = '保存中';
  clearTimeout(saveTimer);
  const epoch = articleEpoch;
  const version = editVersion;
  saveTimer = setTimeout(async () => {
    if (epoch !== articleEpoch || version !== editVersion) return;
    if (setState()) saveStatus.textContent = '本机已保存';
    saveStatus.classList.remove('saving');
    if (hasBlankDraft()) return;
    const saved = await persistCurrentArticle();
    if (saved && epoch === articleEpoch && version === editVersion) scheduleAutoSync();
  }, 780);
}

function canAutoSync() {
  const settings = runtimeConfig.settings;
  if (!currentArticleId || !wechatBinding.mediaId || syncing || reviewPaused()) return false;
  if (wechatBinding.paused || wechatBinding.status !== 'pending') return false;
  // A legacy global pause blocks unattended writes until a per-article decision.
  if (settings.syncPaused && wechatBinding.reviewPaused !== false) return false;
  return Boolean(wechatBinding.autoSyncOverride ?? settings.autoSync);
}

function scheduleAutoSync() {
  clearTimeout(syncTimer);
  if (!canAutoSync()) return;
  const epoch = articleEpoch;
  const version = editVersion;
  const mediaId = wechatBinding.mediaId;
  syncTimer = setTimeout(() => {
    if (epoch !== articleEpoch || version !== editVersion || mediaId !== wechatBinding.mediaId) return;
    if (canAutoSync() && !draftDialog.open && !$('#review-dialog').open) syncDraft({ silent: true });
  }, Number(runtimeConfig.settings.syncDelayMs || 30000));
}

function insertAtSelection(snippet) {
  const formatted = formatMarkdownSelection({
    snippet,
    value: markdownValue(),
    ...markdownSelection(),
  });
  replaceMarkdownSelection(formatted);
  focusMarkdownInput();
  captureHistory();
  render();
  scheduleSave();
}

function focusMarkdownEditor() {
  setMobileView('edit');
  focusMarkdownInput();
  showToast('已定位 Markdown 原文');
}

function setPreviewZoom(nextZoom) {
  previewZoom = Math.min(125, Math.max(80, nextZoom));
  previewFrame.style.setProperty('--preview-zoom', String(previewZoom / 100));
  $('.zoom-label').textContent = `${previewZoom}%`;
}

function scrollRatio(element) {
  if (!element) return 0;
  const maxScroll = element.scrollHeight - element.clientHeight;
  return maxScroll > 0 ? element.scrollTop / maxScroll : 0;
}

function applyScrollRatio(element, ratio) {
  if (!element) return;
  const maxScroll = Math.max(0, element.scrollHeight - element.clientHeight);
  element.scrollTop = Math.round(maxScroll * Math.min(1, Math.max(0, ratio)));
}

function previewScrollElement() {
  return previewFrame.dataset.previewWidth === '375' ? phoneContent : canvasStage;
}

function syncPaneScroll(source) {
  if (syncingPaneScroll) return;
  const from = source === 'editor' ? markdownScrollElement() : previewScrollElement();
  const to = source === 'editor' ? previewScrollElement() : markdownScrollElement();
  if (!from?.clientHeight) return;
  readingPosition = scrollRatio(from);
  if (!to?.clientHeight) return;
  syncingPaneScroll = true;
  applyScrollRatio(to, readingPosition);
  requestAnimationFrame(() => { syncingPaneScroll = false; });
}

function reloadPreview() {
  const stage = previewScrollElement();
  const scrollTop = stage.scrollTop;
  render();
  requestAnimationFrame(() => {
    stage.scrollTop = scrollTop;
  });
  showToast('预览已刷新');
}

function applyInspector() {
  if (!selectedElement) return;
  const color = $('#inspector-color-value').value.trim();
  selectedElement.style.fontSize = `${Number($('#inspector-font-size').value)}px`;
  selectedElement.style.textAlign = $('#inspector-align').value;
  selectedElement.style.marginTop = `${Number($('#inspector-margin-top').value)}px`;
  selectedElement.style.marginBottom = `${Number($('#inspector-margin-bottom').value)}px`;
  selectedElement.style.lineHeight = $('#inspector-line-height').value;
  if (/^#[0-9a-f]{6}$/i.test(color)) selectedElement.style.color = color;
  if (!$('#inspector-border').checked) selectedElement.style.borderLeft = '0';
  else if (/^h[23]$/.test(selectedElement.tagName.toLowerCase())) selectedElement.style.borderLeft = `4px solid ${color || '#3a705e'}`;
  showToast('组件样式已应用到当前画布');
}

function resetInspector() {
  if (!selectedElement) return;
  selectedElement.removeAttribute('style');
  syncInspectorFromElement(selectedElement);
  showToast('已恢复组件默认样式');
}

function clearSelection() {
  selectedElement?.classList.remove('selected-component');
  selectedElement = null;
  selectedIndex = null;
  $('#component-inspector').hidden = true;
  $('#inspector-context').textContent = '从画布选择一个内容块';
  $('#inspector-empty').hidden = false;
  $('#inspector-form').hidden = true;
  $('#selection-label').textContent = '未选择组件';
}

function activateResourceTab(tab) {
  document.querySelectorAll('[data-resource-tab]').forEach((button) => button.classList.toggle('active', button.dataset.resourceTab === tab));
  document.querySelectorAll('[data-resource-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.resourcePanel === tab));
}

function renderWechatIp() {
  const field = $('#wechat-ip-value');
  if (!field) return;
  field.textContent = egressIp || '待确认';
  $('#copy-wechat-ip').disabled = !egressIp;
  $('#wechat-ip-hint').textContent = ipFromWechat
    ? '微信返回的实际出口 IP。追加到白名单后，再测试连接。'
    : egressIp ? '使用这个编辑器的其他公众号也需在各自的白名单中添加此 IP。'
      : '请向部署者确认服务器出口 IPv4，或测试连接查看微信返回的 IP。';
}

async function copyWechatIp() {
  if (!egressIp) return;
  try {
    await navigator.clipboard.writeText(egressIp);
    $('#wechat-ip-hint').textContent = '已复制。请追加到公众号的 IP 白名单，保留已有地址。';
  } catch {
    window.getSelection().selectAllChildren($('#wechat-ip-value'));
    $('#wechat-ip-hint').textContent = '请手动复制选中的 IP。';
  }
}

function openWechatSettings() {
  populateSettings();
  populateThemeEditor();
  activateSettingsSection('wechat');
  $('#settings-dialog').showModal();
}

function activateSettingsSection(section) {
  $('.settings-content').scrollTop = 0;
  $('#settings-test').textContent = section === 'wechat' ? '保存并测试连接' : '测试配置';
  if (section === 'wechat') renderWechatIp();
  document.querySelectorAll('[data-settings-section]').forEach((button) => button.classList.toggle('active', button.dataset.settingsSection === section));
  document.querySelectorAll('[data-settings-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.settingsPanel === section));
}

function resetSettings() {
  $('#settings-author').value = 'Leila';
  $('#settings-default-theme').value = 'clear-reading';
  $('#settings-app-id').value = runtimeConfig.credentials.appId || '';
  $('#settings-app-secret').value = '';
  $('#settings-thumb-media-id').value = runtimeConfig.settings.defaultThumbMediaId || '';
  $('#settings-auto-sync').checked = false;
  $('#settings-sync-delay').value = '30000';
  $('#settings-diagnostic').className = 'diagnostic-panel';
  $('#settings-diagnostic').textContent = '已恢复默认设置，点击保存后生效。';
  showToast('设置已恢复默认值');
}

function exportConfig() {
  const safe = { settings: runtimeConfig.settings || {}, credentials: { appId: runtimeConfig.credentials?.appId || '', secretConfigured: Boolean(runtimeConfig.credentials?.secretConfigured) } };
  download('open-wechat-editor-config.json', JSON.stringify(safe, null, 2), 'application/json;charset=utf-8');
  showToast('已导出不含 AppSecret 的配置');
}

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function themeCss(theme = getTheme()) {
  return `.wechat-article{max-width:640px;margin:0 auto;padding:24px 18px 42px;color:${theme.text};font:${theme.bodySize}px/${theme.lineHeight} -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}.wechat-article h1{margin:0 0 ${theme.paragraph + 4}px;color:${theme.heading};font-size:${theme.h1Size}px;line-height:1.28}.wechat-article h2{margin:${theme.section}px 0 13px;padding-left:11px;border-left:4px solid ${theme.primary};color:${theme.heading};font-size:${theme.h2Size}px;line-height:1.35}.wechat-article h3{margin:23px 0 9px;color:${theme.heading};font-size:${theme.h3Size}px;line-height:1.5}.wechat-article p{margin:0 0 ${theme.paragraph}px}.wechat-article strong{color:${theme.primary};font-weight:750}.wechat-article a{color:${theme.primaryDark}}.wechat-article blockquote{margin:20px 0;padding:13px 15px;border-left:3px solid ${theme.quoteBorder};border-radius:0 4px 4px 0;background:${theme.quoteBg};color:${theme.quoteText};font-size:14px;line-height:1.75}.wechat-article img{max-width:100%;height:auto;border-radius:${theme.imageRadius}px}.wechat-article figcaption{color:${theme.muted};font-size:${theme.captionSize}px;text-align:center}.wechat-article pre{padding:14px;border:1px solid ${theme.border};border-radius:4px;background:${theme.codeBg};color:${theme.codeText};font:12px/1.7 "SFMono-Regular",Menlo,monospace}.wechat-article th{background:${theme.tableHead};color:${theme.primaryDark}}`;
}

function articleExportHtml() {
  const theme = getTheme();
  const title = (documentTitle?.value.trim() || currentRender.title).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const content = currentRender.html;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${themeCss(theme)}</style></head><body><article class="wechat-article">${content}</article></body></html>`;
}

function buildWechatArticle() {
  const settings = runtimeConfig.settings || {};
  const digest = (settings.defaultDigest || currentRender.plainText).slice(0, 120);
  const content = currentRender.html;
  return {
    title: (documentTitle?.value.trim() || currentRender.title).slice(0, 32),
    author: String(settings.defaultAuthor || 'Leila').slice(0, 16),
    digest,
    content,
    content_source_url: '',
    thumb_media_id: articleCoverId() || settings.defaultThumbMediaId || '',
    need_open_comment: settings.needOpenComment ? 1 : 0,
    only_fans_can_comment: settings.onlyFansCanComment ? 1 : 0,
  };
}

async function inspectWechatImages({ silent = false } = {}) {
  if (!requireAuthenticated('登录后才能检查微信图片。')) return null;
  const article = buildWechatArticle();
  try {
    const result = await apiFetch('/api/wechat/images/inspect', { method: 'POST', body: JSON.stringify({ content: article.content }), allowOkFalse: true });
    if (article.content === currentRender.html) updateImageStatus(result);
    if (result.invalidCount) {
      const failed = result.images.filter((image) => image.status !== 'ready' && image.status !== 'already-hosted');
      const first = failed[0];
      const detail = first ? ` ${first.message}` : '';
      throw new Error(`有 ${result.invalidCount} 张图片无法同步。${detail}`);
    }
    if (!silent) showToast(result.uniqueCount ? `图片检查完成：${result.readyCount} 张可同步` : '正文没有图片');
    return result;
  } catch (error) {
    if (!silent) showToast(error.message);
    throw error;
  }
}

async function saveSettings() {
  if (!requireAuthenticated('登录后才能保存公众号配置。')) return;
  const credentials = {
    appId: $('#settings-app-id').value.trim(),
  };
  const appSecret = readAppSecretInput();
  if (appSecret) credentials.appSecret = appSecret;
  const result = await apiFetch('/api/config', {
    method: 'PUT',
    body: JSON.stringify({
      credentials,
      settings: {
        defaultAuthor: $('#settings-author').value.trim(),
        defaultTheme: normalizeThemeId($('#settings-default-theme').value),
        defaultDigest: $('#settings-digest')?.value.trim() || '',
        defaultThumbMediaId: $('#settings-thumb-media-id').value.trim(),
        autoSync: $('#settings-auto-sync').checked,
        syncDelayMs: Number($('#settings-sync-delay').value),
      },
    }),
  });
  runtimeConfig = result;
  setState();
  updateSyncAction();
  updateAppSecretField({ force: true });
  setSettingsSavedAt();
  $('#settings-status').textContent = '已保存';
  $('#settings-dialog').close();
  showToast('设置已保存');
  clearTimeout(syncTimer);
}

function populateSettings() {
  const settings = runtimeConfig.settings || {};
  $('#settings-app-id').disabled = guestMode();
  $('#settings-app-secret').disabled = guestMode();
  $('#wechat-config-login').hidden = !guestMode();
  renderWechatIp();
  $('#settings-app-id').value = runtimeConfig.credentials.appId || '';
  updateAppSecretField({ force: true });
  $('#settings-author').value = settings.defaultAuthor || 'Leila';
  $('#settings-default-theme').value = normalizeThemeId(settings.defaultTheme || themeSelect.value);
  $('#settings-digest').value = settings.defaultDigest || '';
  $('#settings-thumb-media-id').value = settings.defaultThumbMediaId || '';
  $('#settings-auto-sync').checked = Boolean(settings.autoSync);
  $('#settings-sync-delay').value = String(settings.syncDelayMs || 30000);
  $('#settings-diagnostic').textContent = runtimeConfig.credentials.secretConfigured ? '凭证已配置；尚未进行连接诊断。' : '尚未配置 AppID / AppSecret。';
  $('#settings-diagnostic').className = 'diagnostic-panel';
  const stored = getState();
  if (stored?.settingsSavedAt) setSettingsSavedAt(Number(stored.settingsSavedAt));
  $('#settings-status').textContent = runtimeConfig.credentials.secretConfigured ? '已配置' : '尚未测试';
}

async function testConnection() {
  if (guestMode()) {
    $('#wechat-config-login').click();
    return;
  }
  const diagnostic = $('#settings-diagnostic');
  diagnostic.className = 'diagnostic-panel';
  diagnostic.textContent = '正在保存并检查公众号连接…';
  $('#settings-test').disabled = true;
  try {
    await saveSettingsWithoutClosing();
    const result = await apiFetch('/api/wechat/diagnose', { method: 'POST', body: '{}' });
    setSettingsSavedAt();
    diagnostic.className = 'diagnostic-panel ok';
    diagnostic.textContent = result.message;
    $('#settings-status').textContent = '连接正常';
    updateSyncAction();
  } catch (error) {
    diagnostic.className = 'diagnostic-panel error';
    diagnostic.textContent = error.code === 40164 && egressIp
      ? 'IP 白名单校验失败。复制上方出口 IP，在微信后台追加并保存后重试。'
      : error.message;
    $('#settings-status').textContent = '连接失败';
    updateSyncAction();
  } finally {
    $('#settings-test').disabled = false;
    diagnostic.scrollIntoView({ block: 'nearest' });
  }
}

async function saveSettingsWithoutClosing() {
  if (!requireAuthenticated('登录后才能保存公众号配置。')) return runtimeConfig;
  const credentials = { appId: $('#settings-app-id').value.trim() };
  const appSecret = readAppSecretInput();
  if (appSecret) credentials.appSecret = appSecret;
  runtimeConfig = await apiFetch('/api/config', {
    method: 'PUT',
    body: JSON.stringify({
      credentials,
      settings: {
        defaultAuthor: $('#settings-author').value.trim(),
        defaultTheme: normalizeThemeId($('#settings-default-theme').value),
        defaultDigest: $('#settings-digest')?.value.trim() || '',
        defaultThumbMediaId: $('#settings-thumb-media-id').value.trim(),
        autoSync: $('#settings-auto-sync').checked,
        syncDelayMs: Number($('#settings-sync-delay').value),
      },
    }),
  });
  updateAppSecretField({ force: true });
  return runtimeConfig;
}

function articleCoverId() {
  const cover = wechatBinding.cover;
  return cover && cover.appId === runtimeConfig.credentials.appId ? cover.mediaId : '';
}

function coverStatus() {
  if (articleCoverId()) return '已上传 · ' + wechatBinding.cover.name;
  if (runtimeConfig.settings.defaultThumbMediaId) return '使用公众号默认封面';
  return '请选择封面图片';
}

const coverInput = $('#draft-cover-file');
const coverMessage = $('#draft-cover-status');
const coverPreview = $('#cover-preview');
const chooseCover = $('#choose-cover');
const discardCover = $('#discard-cover');
let candidate = '';

function resetChoice() {
  candidate = '';
  coverPreview.hidden = discardCover.hidden = true;
  chooseCover.textContent = '自动配图';
  coverMessage.textContent = coverStatus();
}

function suggestCover() {
  const choices = coverChoices(documentTitle.value.trim() || currentRender.title || '', markdownValue());
  const previous = candidate || wechatBinding.cover?.name?.replace('.jpg', '');
  candidate = choices[(choices.indexOf(previous) + 1) % choices.length];
  coverPreview.src = '/assets/covers/' + candidate + '.jpg';
  coverPreview.hidden = discardCover.hidden = false;
  chooseCover.textContent = '换一张';
  const source = SAMPLE_COVERS.get(candidate) || 'Unsplash';
  coverMessage.textContent = source + ' · 确认同步时将使用这张封面';
}

chooseCover.onclick = suggestCover;
discardCover.onclick = resetChoice;

async function uploadChoice(epoch) {
  const name = candidate + '.jpg';
  const appId = runtimeConfig.credentials.appId;
  const response = await fetch('/assets/covers/' + name);
  if (!response.ok) throw new Error('封面加载失败，请换一张或上传本地图片。');
  const file = await response.blob();
  if (epoch !== articleEpoch) return;
  const result = await apiFetch('/api/wechat/cover/upload', {
    method: 'POST',
    headers: { 'content-type': 'image/jpeg', 'x-wechat-app-id': appId },
    body: file,
  });
  if (epoch !== articleEpoch || result.appId !== runtimeConfig.credentials.appId) {
    throw new Error('文章或公众号已切换，请重新选择封面。');
  }
  markArticleEdited();
  wechatBinding.cover = { appId: result.appId, mediaId: result.mediaId, name };
  setState();
  resetChoice();
}

coverInput.addEventListener('change', async () => {
  const file = coverInput.files[0];
  if (!file) return;
  const articleId = currentArticleId;
  resetChoice();
  chooseCover.disabled = true;
  coverInput.disabled = true;
  $('#confirm-draft').disabled = true;
  try {
    if (!runtimeConfig.credentials.secretConfigured) throw new Error('请先在设置中连接公众号。');
    if (!file.size || file.size > 12 * 1024 * 1024) throw new Error('请选择 12 MB 以内的有效图片。');
    draftProgress.textContent = '正在上传封面…';
    const result = await apiFetch('/api/wechat/cover/upload', {
      method: 'POST',
      headers: { 'content-type': file.type, 'x-wechat-app-id': runtimeConfig.credentials.appId },
      body: file,
    });
    if (articleId !== currentArticleId || result.appId !== runtimeConfig.credentials.appId) return;
    markArticleEdited();
    wechatBinding.cover = { appId: result.appId, mediaId: result.mediaId, name: file.name };
    setState();
    const saved = await persistCurrentArticle();
    draftProgress.textContent = '封面已上传，确认后将同步到微信草稿箱。';
    coverMessage.textContent = saved ? coverStatus() : '封面已上传，文章暂存于本机浏览器';
  } catch (error) {
    draftProgress.textContent = error.message;
    coverMessage.textContent = coverStatus();
  } finally {
    coverInput.value = '';
    chooseCover.disabled = false;
    coverInput.disabled = false;
    $('#confirm-draft').disabled = false;
  }
});

const draftDialog = $('#draft-dialog');
const draftProgress = $('#draft-progress');
const confirmDraft = $('#confirm-draft');
const draftSettings = $('#draft-settings');

function setDraftBusy(busy) {
  syncing = busy;
  updateSyncAction();
  for (const control of draftDialog.querySelectorAll('button, input')) control.disabled = busy;
}

draftDialog.addEventListener('cancel', (event) => {
  if (syncing || coverInput.disabled) event.preventDefault();
});

draftSettings.onclick = () => {
  draftDialog.close();
  openWechatSettings();
};

function showProgress(message, silent) {
  syncStatus.textContent = message;
  if (!silent) draftProgress.textContent = message;
}

async function syncDraft({ silent = false, configure = false, confirmed = false } = {}) {
  if (syncing || coverInput.disabled) return;
  if (silent && authState.enabled && !authState.authenticated) return;
  if (!requireAuthenticated('登录后才能同步微信草稿。')) return;
  if (reviewPaused()) {
    if (!silent) openReviewDialog();
    return;
  }
  if (silent && !canAutoSync()) return;
  const epoch = articleEpoch;
  let version = editVersion;
  clearTimeout(syncTimer);
  verifiedDraft = null;
  if (!silent && !draftDialog.open) openDraftDialog();
  setDraftBusy(true);
  draftSettings.hidden = true;
  let articleId = currentArticleId;
  let written = false;
  let submitted = false;
  try {
    if (!markdownValue().trim()) throw new Error('请先输入文章正文。');
    if (!runtimeConfig.credentials.secretConfigured || !runtimeConfig.credentials.appId) {
      draftSettings.hidden = false;
      throw new Error('请先在公众号设置中填写 AppID 和 AppSecret，再测试连接。');
    }
    if (!silent) {
      showProgress('正在检查公众号连接…', false);
      draftSettings.hidden = false;
      await apiFetch('/api/wechat/diagnose', { method: 'POST', body: '{}' });
      draftSettings.hidden = true;
    }
    if (epoch !== articleEpoch) return;
    if (confirmed && candidate) {
      if (version !== editVersion) throw new Error('文章已修改，请重新选择封面。');
      showProgress('正在上传选中的封面…', false);
      await uploadChoice(epoch);
      if (epoch !== articleEpoch) return;
      version = editVersion;
    }
    const article = buildWechatArticle();
    if (!article.thumb_media_id || configure) {
      if (!silent && !article.thumb_media_id) suggestCover();
      showProgress(article.thumb_media_id ? '连接正常，可更换封面或确认同步。' : '请确认推荐封面，也可以换一张或上传本地图片。', silent);
      return;
    }
    if (confirmed) wechatBinding.autoSyncOverride = $('#draft-auto-sync').checked;
    showProgress('正在保存文章并检查正文图片…', silent);
    const saved = await persistCurrentArticle();
    if (!saved) throw new Error('文章保存失败，请检查登录状态和网络。');
    articleId = saved.id;
    if (epoch !== articleEpoch) return;
    if (saved.wechat?.mediaId && !wechatBinding.mediaId) {
      wechatBinding = normalizeBinding(saved.wechat);
      setState();
      throw new Error('已恢复原草稿绑定，请返回编辑器确认后再同步。');
    }
    await inspectWechatImages({ silent: true });
    if (epoch !== articleEpoch) return;
    if (version !== editVersion || JSON.stringify(article) !== JSON.stringify(buildWechatArticle())) throw new Error('文章已修改，请重新同步。');
    const mediaId = wechatBinding.mediaId;
    const index = wechatBinding.index || 0;
    showProgress(mediaId ? '正在上传图片并更新原草稿…' : '正在上传图片并创建微信草稿…', silent);
    submitted = true;
    const result = await apiFetch(mediaId ? '/api/wechat/draft/update' : '/api/wechat/draft/add', {
      method: 'POST', body: JSON.stringify({ articleId, mediaId, index, article }),
    });
    if (epoch !== articleEpoch) return;
    if (!result.mediaId) throw new Error('未收到草稿编号，请先核对微信草稿箱。');
    written = true;
    wechatBinding = {
      ...wechatBinding, mediaId: result.mediaId, status: result.pending || version !== editVersion ? 'pending' : 'synced',
      paused: false, reviewPaused: false, lastSyncError: null, retryable: false,
    };
    if (!result.pending) wechatBinding.syncedAt = Date.now();
    setState();
    await persistCurrentArticle();
    if (epoch !== articleEpoch) return;
    confirmDraft.textContent = '更新草稿';
    $('#draft-media-id').textContent = result.mediaId.slice(0, 12) + '…';
    if (result.pending) throw new Error('已绑定已有草稿，请重新同步最新修改。');
    showProgress('已写入，正在回读微信草稿…', silent);
    const check = await verifyReviewDraft({
      mediaId: result.mediaId, index, expected: article,
      fetchDraft: (id) => apiFetch('/api/wechat/draft/' + encodeURIComponent(id)),
    });
    if (epoch !== articleEpoch || result.mediaId !== wechatBinding.mediaId) return;
    if (check.status !== 'verified') throw new Error(check.message);
    if (version !== editVersion || JSON.stringify(article) !== JSON.stringify(buildWechatArticle())) throw new Error('本地又有修改，请同步最新版本。');
    wechatBinding.status = 'verified';
    verifiedDraft = { articleId, mediaId: result.mediaId, version };
    if (silent) {
      setState();
      if (!await persistCurrentArticle()) throw new Error('微信已核对，本机同步状态待保存。');
      return;
    }
    if (!hasCurrentVerification()) return;
    const paused = await persistReviewPause(true);
    if (epoch !== articleEpoch || version !== editVersion) return;
    if (!paused) throw new Error('微信草稿已核对，但暂停状态保存失败，请检查连接。');
    draftDialog.close();
    showToast('微信草稿已核对，本篇已进入审核');
  } catch (error) {
    if (epoch !== articleEpoch) return;
    if (submitted && !written && version === editVersion) {
      wechatBinding.status = 'sync-failed';
      setState();
      await persistCurrentArticle();
      if (epoch !== articleEpoch) return;
    }
    if (error.code === 40164 || error.code === 40125 || error.code === 40001) draftSettings.hidden = false;
    if (silent) showToast(error.message);
    else draftProgress.textContent = error.message;
  } finally {
    setDraftBusy(false);
    if (epoch === articleEpoch && version !== editVersion) scheduleAutoSync();
  }
}

async function deleteWechatDraft() {
  if (!requireAuthenticated('登录后才能删除微信草稿。')) return;
  if (!wechatBinding.mediaId) return;
  const title = documentTitle?.value.trim() || currentRender.title || '未命名文章';
  const mediaId = wechatBinding.mediaId;
  if (!window.confirm(`确定删除「${title}」对应的微信草稿？\nmedia_id：${mediaId.slice(0, 12)}…\n此操作不可撤销。`)) return;
  try {
    await apiFetch(`/api/wechat/draft/${encodeURIComponent(mediaId)}?articleId=${encodeURIComponent(currentArticleId || '')}`, { method: 'DELETE', body: JSON.stringify({ articleId: currentArticleId }) });
    if (mediaId !== wechatBinding.mediaId) return;
    clearTimeout(syncTimer);
    verifiedDraft = null;
    wechatBinding = normalizeBinding({ cover: wechatBinding.cover });
    setState();
    await persistCurrentArticle();
    updateSyncAction();
    $('#draft-dialog')?.close();
    showToast('微信草稿已删除，本机文章仍保留');
  } catch (error) {
    showToast(`删除失败：${error.message}`);
  }
}

function openDraftDialog() {
  if (!requireAuthenticated('登录后才能使用微信草稿；不登录可复制公众号格式。')) return;
  $('#draft-title').textContent = documentTitle?.value.trim() || currentRender.title;
  $('#draft-theme').textContent = `${getTheme(themeSelect.value).name} · v${getTheme(themeSelect.value).version || 1}`;
  $('#draft-media-id').textContent = wechatBinding.mediaId ? `${wechatBinding.mediaId.slice(0, 12)}…` : '尚未绑定';
  $('#draft-dialog-title').textContent = wechatBinding.mediaId ? '微信草稿' : '创建微信草稿';
  $('#confirm-draft').textContent = wechatBinding.mediaId ? '更新草稿' : '确认创建';
  $('#delete-draft').hidden = !wechatBinding.mediaId;
  $('#draft-auto-sync').checked = Boolean(wechatBinding.autoSyncOverride ?? runtimeConfig.settings.autoSync);
  resetChoice();
  $('#draft-dialog').showModal();
}

function hasCurrentVerification() {
  return Boolean(currentArticleId && wechatBinding.mediaId && wechatBinding.status === 'verified' &&
    verifiedDraft?.articleId === currentArticleId && verifiedDraft.mediaId === wechatBinding.mediaId &&
    verifiedDraft.version === editVersion);
}

function openReviewDialog() {
  if (!reviewPaused()) return;
  $('#review-heading').textContent = '恢复本篇同步？';
  $('.review-state').textContent = '审核中';
  $('#review-summary-title').textContent = documentTitle.value.trim() || currentRender.title;
  $('#review-summary-theme').textContent = getTheme().name;
  $('#review-summary-sync').textContent = '已暂停';
  $('#review-note').textContent = '恢复后可以更新原稿，请先确认微信后台的手工修改已保留。';
  $('#review-dialog').showModal();
}

async function persistReviewPause(paused) {
  const previous = wechatBinding;
  clearTimeout(syncTimer);
  const epoch = articleEpoch;
  wechatBinding = {
    ...previous, paused, reviewPaused: paused,
    resumeStatus: paused ? previous.status : null,
    status: paused ? 'reviewing' : previous.resumeStatus || 'synced',
  };
  const saved = await persistCurrentArticle();
  if (epoch !== articleEpoch) return false;
  if (!saved) {
    wechatBinding = previous;
    setState();
    if (!paused) $('#review-note').textContent = '保存同步状态失败，请检查连接后重试。';
    return false;
  }
  setState();
  updateSyncAction();
  $('#review-dialog').close();
  return true;
}

async function resumeReview() {
  if (!await persistReviewPause(false)) return;
  updateSyncAction();
  showToast('已恢复，请点击同步到公众号更新原稿');
}

async function copyRichText() {
  const theme = getTheme();
  const styledContent = currentRender.html;
  const html = `<article class="wechat-article" style="max-width:640px;margin:0 auto;padding:24px 18px 42px;color:${theme.text};font:${theme.bodySize}px/${theme.lineHeight} -apple-system,BlinkMacSystemFont,&quot;PingFang SC&quot;,&quot;Microsoft YaHei&quot;,sans-serif">${styledContent}</article>`;
  const text = currentRender.plainText || preview.innerText;
  try {
    if (navigator.clipboard?.write && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    } else {
      const holder = document.createElement('div');
      holder.contentEditable = 'true';
      holder.innerHTML = html;
      holder.style.cssText = 'position:fixed;left:-99999px;top:0;opacity:0;pointer-events:none;';
      document.body.append(holder);
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(holder);
      selection.removeAllRanges();
      selection.addRange(range);
      if (!document.execCommand('copy')) throw new Error('COPY_NOT_SUPPORTED');
      selection.removeAllRanges();
      holder.remove();
    }
    showToast('已复制公众号格式，可粘贴到微信后台');
  } catch {
    showToast('浏览器未授权剪贴板，请手动选择预览内容');
  }
}

function updatePhoneTime() {
  $('#phone-time').textContent = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

let phoneClock;
function setPreviewWidth(width) {
  const ratio = scrollRatio(previewScrollElement());
  clearInterval(phoneClock);
  if (width === '375') {
    updatePhoneTime();
    phoneClock = setInterval(updatePhoneTime, 60000);
  }
  const normalizedWidth = width === '375' ? '375' : 'fit';
  previewFrame.dataset.previewWidth = normalizedWidth;
  applyScrollRatio(previewScrollElement(), ratio);
  previewFrame.style.setProperty('--preview-width', normalizedWidth === 'fit' ? '100%' : '375px');
  document.querySelectorAll('.width-button').forEach((button) => {
    const selected = button.dataset.width === normalizedWidth;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
}

const compactLayout = window.matchMedia('(max-width: 680px)');
const fileMenu = $('#file-menu');
const exportMenu = $('#export-menu');
const sidebarToggle = $('.sidebar-toggle');
const sidebarPreference = STORAGE_KEY + ':sidebarCollapsed';
const previewToggle = $('[data-action="markdown-drawer"]');
const mobileButtons = document.querySelectorAll('.mobile-switch button');

function setSidebarCollapsed(collapsed) {
  $('.app-shell').classList.toggle('sidebar-collapsed', collapsed);
  sidebarToggle.title = collapsed ? '展开侧栏' : '收起侧栏';
  sidebarToggle.setAttribute('aria-label', sidebarToggle.title);
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
}

try {
  setSidebarCollapsed(localStorage.getItem(sidebarPreference) === 'true');
} catch { /* Use the default layout when storage is unavailable. */ }

sidebarToggle.addEventListener('click', () => {
  const collapsed = sidebarToggle.getAttribute('aria-expanded') === 'true';
  const ratio = scrollRatio(input);
  exportMenu.hidePopover?.();
  setSidebarCollapsed(collapsed);
  applyScrollRatio(input, ratio);
  if (!canvasPanel.hidden) applyScrollRatio(previewScrollElement(), ratio);
  try {
    localStorage.setItem(sidebarPreference, String(collapsed));
  } catch { /* The current tab still keeps the selected layout. */ }
});

function setPreviewOpen(open) {
  const ratio = scrollRatio(input);
  canvasPanel.hidden = !open;
  editorWorkbench.classList.toggle('preview-collapsed', !open);
  previewToggle.title = open ? '展开编辑' : '恢复预览';
  previewToggle.setAttribute('aria-label', previewToggle.title);
  previewToggle.setAttribute('aria-expanded', String(open));
  applyScrollRatio(input, ratio);
  if (open) applyScrollRatio(previewScrollElement(), ratio);
}

function setMobileView(view) {
  if (!compactLayout.matches || editorWorkbench.dataset.mobileView === view) return;
  const preview = previewScrollElement();
  const showPreview = view === 'preview';
  const ratio = scrollRatio(showPreview ? input : preview);
  editorWorkbench.dataset.mobileView = view;
  mobileButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.action === view)));
  applyScrollRatio(showPreview ? preview : input, ratio);
}

function adaptWorkspace() {
  exportMenu.hidePopover?.();
  if (compactLayout.matches) {
    fileMenu.setAttribute('popover', 'auto');
    if (canvasPanel.hidden) setPreviewOpen(true);
  } else {
    fileMenu.removeAttribute('popover');
  }
  // Crossing the breakpoint changes line wrapping in both panes.
  applyScrollRatio(input, readingPosition);
  applyScrollRatio(previewScrollElement(), readingPosition);
}

// Older embedded browsers use the same menu buttons without native popovers.
if (!exportMenu.hidePopover) {
  for (const toggle of document.querySelectorAll('[popovertarget]')) {
    const menu = document.getElementById(toggle.getAttribute('popovertarget'));
    document.addEventListener('click', event => {
      const open = toggle.contains(event.target) && !menu.classList.contains('menu-open');
      if (!open && menu.contains(event.target) && event.target.closest('[popovertarget]')) return;
      menu.classList.toggle('menu-open', open);
      toggle.setAttribute('aria-expanded', String(open));
    });
  }
}

compactLayout.addEventListener('change', adaptWorkspace);
adaptWorkspace();
exportMenu.addEventListener('beforetoggle', event => {
  if (event.newState !== 'open') return;
  const trigger = $('[popovertarget="export-menu"]').getBoundingClientRect();
  exportMenu.style.top = Math.max(8, Math.min(trigger.top, window.innerHeight - 108)) + 'px';
  exportMenu.style.left = Math.min(trigger.right + 8, window.innerWidth - 180) + 'px';
});
fileMenu.addEventListener('click', event => {
  if (!event.target.closest('[data-action], #account-button')) return;
  exportMenu.hidePopover?.();
  if (compactLayout.matches) fileMenu.hidePopover?.();
});

const previousSampleDigests = new Map([
  [696, 'IMwK8vInex1Pau8e5vxXuNHfdl5EI5DpZ8GNzHzOAFQ='],
  [1488, 'FaDH3cPG1dKUN3Wq7cxGCs8NvAXHl1ZXb6l+Tg9Z9Tk='],
  [1832, '9+ygCmDq9vgbew8f0qY6Z/T3zJxTPc8ZLca5PDMS0X8='],
]);

async function isPreviousSample(stored) {
  if (stored?.articleId || stored?.localDraftId || stored?.wechat?.mediaId || stored?.wechat?.cover) return false;
  if (stored?.wechat?.status && stored.wechat.status !== 'local-only') return false;
  if (typeof stored?.markdown !== 'string' || !globalThis.crypto?.subtle) return false;
  const expected = previousSampleDigests.get(stored.markdown.length);
  if (!expected) return false;
  if (stored.title && stored.title !== stored.markdown.split('\n', 1)[0].slice(2)) return false;
  // Match the complete, unedited previous sample, including its whitespace.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stored.markdown));
  return btoa(String.fromCharCode(...new Uint8Array(digest))) === expected;
}

function loadMarkdown(stored = getState()) {
  if (isReviewArticle(stored)) {
    startBlankArticle();
    return;
  }
  localDraftId = stored?.localDraftId || null;
  if (stored?.articleId) {
    currentArticleId = stored.articleId;
    wechatBinding = normalizeBinding(stored.wechat);
  }
  if (typeof stored?.markdown === 'string') {
    const repairedMarkdown = normalizeLegacyMultilineFormatting(stored.markdown);
    setMarkdownValue(repairedMarkdown);
    if (documentTitle && stored.title) documentTitle.value = stored.title;
    if (stored.theme) {
      pendingThemeId = stored.theme;
      if (THEMES[normalizeThemeId(stored.theme)]) themeSelect.value = normalizeThemeId(stored.theme);
    }
    applyTheme(themeSelect.value);
    if (stored.markdown) showToast(repairedMarkdown === stored.markdown ? '已从本机恢复上次编辑内容' : '已修复旧版跨段格式，预览已恢复');
    if (repairedMarkdown !== stored.markdown) setState();
    return;
  }
  setMarkdownValue(DEFAULT_MARKDOWN);
  applyTheme(themeSelect.value);
}

document.querySelectorAll('[data-insert]').forEach((button) => button.addEventListener('click', () => insertAtSelection(button.dataset.insert)));
document.querySelectorAll('.width-button').forEach((button) => button.addEventListener('click', () => setPreviewWidth(button.dataset.width)));
document.querySelectorAll('[data-resource-tab]').forEach((button) => button.addEventListener('click', () => activateResourceTab(button.dataset.resourceTab)));
document.querySelectorAll('[data-component-type]').forEach((button) => button.addEventListener('click', () => {
  activateResourceTab('templates');
  insertAtSelection(button.dataset.componentType === 'quote' ? '> 一段值得强调的话\n\n' : button.dataset.componentType === 'heading' ? '## 小节标题\n\n' : '\n');
}));

input.addEventListener('input', () => { captureHistory(); render(); scheduleSave(); });
input.addEventListener('paste', (event) => {
  const clipboardText = event.clipboardData?.getData('text/plain') || '';
  if (!clipboardText) return;
  const normalizedText = normalizePastedMarkdown(clipboardText);
  if (normalizedText === clipboardText) return;
  event.preventDefault();
  input.setRangeText(normalizedText, input.selectionStart, input.selectionEnd, 'end');
  captureHistory();
  render();
  scheduleSave();
  showToast('已识别粘贴的图片地址');
});
input.addEventListener('scroll', () => syncPaneScroll('editor'), { passive: true });
for (const pane of [canvasStage, phoneContent]) {
  pane.addEventListener('scroll', () => {
    if (pane === previewScrollElement()) syncPaneScroll('preview');
  }, { passive: true });
}
documentTitle?.addEventListener('input', () => { updateMeta(); scheduleSave(); });
input.addEventListener('dragover', (event) => event.preventDefault());
input.addEventListener('drop', async (event) => {
  event.preventDefault();
  const file = event.dataTransfer.files?.[0];
  if (file?.name.endsWith('.md') || file?.name.endsWith('.markdown')) {
    const epoch = articleEpoch;
  const markdown = await file.text();
  if (epoch !== articleEpoch) return;
  setMarkdownValue(markdown);
    captureHistory();
    render();
    scheduleSave();
    showToast(`已导入 ${file.name}`);
  }
});

document.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => {
  const action = button.dataset.action;
  if (action === 'login') { openLoginDialog(); return; }
  if (action === 'open-register') { openRegisterDialog(); return; }
  if (action === 'logout') { logout().catch(() => {}); return; }
  if (action === 'close-login') { returnToWechatSettings = false; closeLoginDialog(); return; }
  if (action === 'close-register') { closeRegisterDialog(); return; }
  if (action === 'undo') { restoreHistory(historyIndex - 1); return; }
  if (action === 'redo') { restoreHistory(historyIndex + 1); return; }
  if (action === 'preview' || action === 'edit') { setMobileView(action); return; }
  if (action === 'close-preview') {
    setPreviewOpen(false);
    showToast('已收起文章预览');
    return;
  }
  if (action === 'back') { openArticlesDialog(); return; }
  if (action === 'markdown-drawer') {
    setPreviewOpen(canvasPanel.hidden);
    if (canvasPanel.hidden) focusMarkdownInput();
    return;
  }
  if (action === 'zoom-out') { setPreviewZoom(previewZoom - 10); return; }
  if (action === 'zoom-in') { setPreviewZoom(previewZoom + 10); return; }
  if (action === 'reload-preview') { reloadPreview(); return; }
  if (action === 'clear-selection') { clearSelection(); return; }
  if (action === 'apply-inspector') { applyInspector(); return; }
  if (action === 'reset-inspector') { resetInspector(); return; }
  if (action === 'settings-test') { testConnection(); return; }
  if (action === 'settings-reset') { resetSettings(); return; }
  if (action === 'inspect-images') { inspectWechatImages().catch(() => {}); return; }
  if (action === 'theme-reset') { populateThemeEditor(); return; }
  if (action === 'theme-copy') { saveThemeEditor({ copy: true }).catch((error) => showToast(error.message)); return; }
  if (action === 'theme-save') { saveThemeEditor().catch((error) => showToast(error.message)); return; }
  if (action === 'new-article') { createNewArticle().catch((error) => showToast(error.message)); return; }
  if (action === 'delete-article') { deleteArticleById(button.dataset.articleId).catch((error) => showToast(error.message)); return; }
  if (action === 'delete-draft') { deleteWechatDraft(); return; }
  if (action === 'export-config') { exportConfig(); return; }
  if (action === 'wechat-settings') { openWechatSettings(); return; }
  if (action === 'settings') {
    populateSettings();
    populateThemeEditor();
    if (!runtimeConfig.credentials.secretConfigured) activateSettingsSection('wechat');
    $('#settings-dialog').showModal();
    return;
  }
  if (action === 'draft') { syncDraft({ configure: true }); return; }
  if (action === 'resume-review') {
    resumeReview().catch((error) => showToast(error.message));
    return;
  }
  if (action === 'sync') { syncDraft(); return; }
  if (action === 'import') $('#md-file-input').click();
  if (action === 'export-md') { download(`${currentRender.title || 'article'}.md`, markdownValue(), 'text/markdown;charset=utf-8'); showToast('Markdown 已导出'); }
  if (action === 'export-html') { download(`${currentRender.title || 'article'}.html`, articleExportHtml(), 'text/html;charset=utf-8'); showToast('微信兼容 HTML 已导出'); }
  if (action === 'copy') copyRichText();
  if (action === 'new') createNewArticle().catch((error) => showToast(error.message));
}));

$('#copy-wechat-ip')?.addEventListener('click', copyWechatIp);
$('#wechat-config-login').addEventListener('click', () => {
  returnToWechatSettings = true;
  $('#settings-dialog').close();
  openLoginDialog();
});
document.querySelectorAll('[data-settings-section]').forEach((button) => button.addEventListener('click', () => activateSettingsSection(button.dataset.settingsSection)));

$('#md-file-input').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const epoch = articleEpoch;
  const markdown = await file.text();
  if (epoch !== articleEpoch) return;
  setMarkdownValue(markdown);
  captureHistory();
  render();
  scheduleSave();
  setMobileView('edit');
  showToast(`已导入 ${file.name}`);
  event.target.value = '';
});

$('#auth-login-form')?.addEventListener('submit', submitLogin);
$('#auth-register-request')?.addEventListener('click', requestRegistrationCode);
$('#auth-register-verify')?.addEventListener('click', verifyRegistration);
$('#auth-password-toggle')?.addEventListener('click', (event) => {
  const field = $('#auth-password');
  const visible = field.type === 'text';
  field.type = visible ? 'password' : 'text';
  event.currentTarget.textContent = visible ? '显示' : '隐藏';
});
$('#auth-register-password-toggle')?.addEventListener('click', (event) => {
  const field = $('#auth-register-password');
  const visible = field.type === 'text';
  field.type = visible ? 'password' : 'text';
  event.currentTarget.textContent = visible ? '显示' : '隐藏';
});

$('#settings-app-secret')?.addEventListener('focus', (event) => {
  if (event.currentTarget.dataset.masked === 'true') {
    event.currentTarget.value = '';
    event.currentTarget.dataset.masked = 'false';
    event.currentTarget.placeholder = '输入新的 AppSecret 可替换';
  }
});
$('#settings-app-secret')?.addEventListener('input', (event) => {
  event.currentTarget.dataset.masked = 'false';
});
$('#settings-app-secret')?.addEventListener('blur', () => updateAppSecretField());

$('#theme-picker').addEventListener('click', () => {
  const choices = $('#theme-choices');
  choices.replaceChildren();
  const sample = '<h2>小节标题</h2><p>文字的节奏，来自字号、行距与留白。</p><blockquote>一段值得强调的引用</blockquote>';
  for (const theme of Object.values(THEMES)) {
    const choice = document.createElement('button');
    choice.type = 'button';
    choice.dataset.themeId = theme.id;
    choice.setAttribute('aria-pressed', String(themeSelect.value === theme.id));
    const name = document.createElement('strong');
    name.textContent = theme.name;
    const example = document.createElement('div');
    example.setAttribute('aria-hidden', 'true');
    example.innerHTML = inlineWechatHtml(sample, theme);
    choice.append(name, example);
    choice.addEventListener('click', () => {
      $('#theme-dialog').close();
      if (themeSelect.value === theme.id) return;
      themeSelect.value = theme.id;
      themeSelect.dispatchEvent(new Event('change'));
    });
    choices.append(choice);
  }
  $('#theme-dialog').showModal();
  choices.querySelector('[aria-pressed="true"]')?.focus();
});

themeSelect.addEventListener('change', () => {
  render();
  scheduleSave();
  setState();
  showToast(`已应用「${getTheme().name}」`);
});

$('#theme-editor-select')?.addEventListener('change', (event) => populateThemeEditor(themeRecords.get(event.target.value)));
$('#theme-editor-primary')?.addEventListener('input', (event) => { $('#theme-editor-primary-value').value = event.target.value; });
$('#theme-editor-text')?.addEventListener('input', (event) => { $('#theme-editor-text-value').value = event.target.value; });
$('#theme-editor-primary-value')?.addEventListener('change', (event) => { if (/^#[0-9a-f]{6}$/i.test(event.target.value)) $('#theme-editor-primary').value = event.target.value; });
$('#theme-editor-text-value')?.addEventListener('change', (event) => { if (/^#[0-9a-f]{6}$/i.test(event.target.value)) $('#theme-editor-text').value = event.target.value; });
$('#theme-json')?.addEventListener('input', () => {
  try {
    const draft = JSON.parse($('#theme-json').value);
    const primary = draft.colors?.primary;
    const textColor = draft.colors?.text;
    if (/^#[0-9a-f]{6}$/i.test(primary || '')) { $('#theme-editor-primary').value = primary; $('#theme-editor-primary-value').value = primary; }
    if (/^#[0-9a-f]{6}$/i.test(textColor || '')) { $('#theme-editor-text').value = textColor; $('#theme-editor-text-value').value = textColor; }
    if (draft.typography?.bodySize !== undefined) $('#theme-editor-body-size').value = String(draft.typography.bodySize);
    if (draft.typography?.lineHeight !== undefined) $('#theme-editor-line-height').value = String(draft.typography.lineHeight);
    updateThemeLivePreview(toRuntimeTheme(draft));
    $('#theme-editor-status').textContent = '未保存修改';
  } catch {
    $('#theme-editor-status').textContent = 'JSON 待修正';
  }
});
$('#article-search')?.addEventListener('input', (event) => renderArticleList(event.target.value));

confirmDraft.addEventListener('click', () => syncDraft({ confirmed: true }));
$('#settings-save').addEventListener('click', async () => {
  if (guestMode()) {
    $('#wechat-config-login').click();
    return;
  }
  try { await saveSettings(); } catch (error) { showToast(error.message); }
});

$('#inspector-color').addEventListener('input', (event) => { $('#inspector-color-value').value = event.target.value; });
$('#inspector-color-value').addEventListener('change', (event) => { if (/^#[0-9a-f]{6}$/i.test(event.target.value)) $('#inspector-color').value = event.target.value; });
document.addEventListener('keydown', (event) => {
  const modifier = event.metaKey || event.ctrlKey;
  if (!modifier) return;
  if (event.key.toLowerCase() === 's') { event.preventDefault(); if (setState()) showToast('已保存到本机'); }
  if (event.key.toLowerCase() === 'z' && !event.shiftKey) { event.preventDefault(); restoreHistory(historyIndex - 1); }
  if ((event.key.toLowerCase() === 'z' && event.shiftKey) || event.key.toLowerCase() === 'y') { event.preventDefault(); restoreHistory(historyIndex + 1); }
  if (event.key.toLowerCase() === 'e') { event.preventDefault(); focusMarkdownEditor(); }
});

async function initializeEditor() {
  input.readOnly = true;
  documentTitle.readOnly = true;
  await loadAuthSession();
  const stored = getState();
  if (await isPreviousSample(stored)) {
    pendingThemeId = stored.theme;
    if (stored.theme) themeSelect.value = normalizeThemeId(stored.theme);
    loadMarkdown(null);
  } else {
    loadMarkdown(stored);
  }
  captureHistory();
  render();
  setPreviewWidth('fit');
  setPreviewZoom(100);
  updateSyncAction();
  input.readOnly = false;
  documentTitle.readOnly = false;
  if (!guestMode()) await Promise.all([loadRuntimeConfig(), loadThemes()]);
  await loadArticleWorkspace({ initial: true });
  const action = sessionStorage.getItem('editor-after-login');
  sessionStorage.removeItem('editor-after-login');
  if (action === 'wechat' && authState.authenticated) openWechatSettings();
  if (action === 'login' && authState.authenticated) showToast('已登录，已打开你的工作区');
  if (action === 'logout') showToast('已退出登录');
  if (action === 'password') {
    openLoginDialog();
    selectLoginMode(false);
    showToast('密码已更新，请重新登录');
  }
}

initializeEditor();
