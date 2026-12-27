import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const editorRoot = new URL('../apps/wechat-editor/', import.meta.url);

test('editor shell exposes the complete local-first writing workflow', async () => {
  const html = await readFile(new URL('index.html', editorRoot), 'utf8');

  for (const contract of [
    'id="markdown-input"',
    'id="wechat-preview"',
    'data-preview-width="fit"',
    'id="theme-select"',
    '清晰阅读',
    '本机已保存',
    '导入 Markdown',
    '导出 Markdown',
    '导出 HTML',
    '复制公众号格式',
    '创建微信草稿',
  ]) {
    assert.match(html, new RegExp(contract), `missing editor contract: ${contract}`);
  }

  assert.doesNotMatch(html, /data-insert="!\[图片说明\]\(\/assets\/editorial-cover\.svg\)"/);
  assert.doesNotMatch(html, /title="图片"/);
});

test('article list exposes a direct delete action without nesting interactive buttons', async () => {
  const [html, app] = await Promise.all([
    readFile(new URL('index.html', editorRoot), 'utf8'),
    readFile(new URL('src/app.mjs', editorRoot), 'utf8'),
  ]);

  assert.match(html, /id="article-list"/);
  assert.match(app, /class="article-list-item-main article-list-main"/);
  assert.match(app, /data-action="delete-article"/);
  assert.match(app, /action === 'delete-article'/);
  assert.match(app, /function deleteArticleById\(/);
});

test('review pause is persisted to the local service instead of only browser state', async () => {
  const app = await readFile(new URL('src/app.mjs', editorRoot), 'utf8');

  assert.match(app, /function persistReviewPause\(/);
  assert.match(app, /await persistReviewPause\(true\)/);
  assert.match(app, /await persistCurrentArticle\(\)/);
  assert.doesNotMatch(app, /settings:\s*\{\s*syncPaused:/);
});

test('custom theme selection survives the initial load before theme options arrive', async () => {
  const app = await readFile(new URL('src/app.mjs', editorRoot), 'utf8');

  assert.match(app, /let pendingThemeId = null/);
  assert.match(app, /pendingThemeId\s*=\s*stored\.theme/);
  assert.match(app, /pendingThemeId \|\| themeSelect\.value/);
});

test('custom theme tokens are applied to the live preview instead of only changing the select label', async () => {
  const app = await readFile(new URL('src/app.mjs', editorRoot), 'utf8');

  assert.match(app, /--theme-\$\{/);
  assert.match(app, /--theme-image-radius/);
});

test('review mode blocks manual sync until the author explicitly resumes it', async () => {
  const [html, app] = await Promise.all([
    readFile(new URL('index.html', editorRoot), 'utf8'),
    readFile(new URL('src/app.mjs', editorRoot), 'utf8'),
  ]);

  assert.match(html, /data-action="resume-review"/);
  assert.match(app, /function resumeReview\(/);
  assert.match(app, /if \(reviewPaused\(\)\)/);
  assert.match(app, /action === 'resume-review'/);
});

test('saved AppSecret is represented by a non-destructive mask in settings', async () => {
  const app = await readFile(new URL('../apps/wechat-editor/src/app.mjs', import.meta.url), 'utf8');

  assert.match(app, /MASKED_APP_SECRET\s*=\s*['"]••••••••['"]/);
  assert.match(app, /dataset\.masked\s*===\s*['"]true['"]/);
  assert.match(app, /if \(appSecret\) credentials\.appSecret = appSecret/);
  assert.match(app, /updateAppSecretField\(\{ force: true \}\)/);
});

test('clear-reading theme keeps the approved identity and reading scale', async () => {
  const raw = await readFile(new URL('themes/clear-reading.json', editorRoot), 'utf8');
  const theme = JSON.parse(raw);

  assert.equal(theme.id, 'clear-reading');
  assert.equal(theme.name, '清晰阅读');
  assert.equal(theme.colors.primary, '#176b5b');
  assert.equal(theme.typography.bodySize, 16);
  assert.equal(theme.typography.lineHeight, 1.8);
  assert.equal(theme.typography.h2Size, 20);
});

test('markdown renderer covers article blocks and escapes unsafe raw HTML', async () => {
  const { renderMarkdown } = await import(
    new URL('src/markdown-renderer.mjs', editorRoot)
  );
  const source = [
    '# 主标题',
    '',
    '正文包含 **重点**、`行内代码`、<u>强调</u> 和 [链接](https://example.com)。',
    '',
    '## 章节',
    '',
    '> 一段引用',
    '',
    '- 第一项',
    '- 第二项',
    '',
    '![图片说明](/assets/editorial-cover.svg)',
    '',
    '```js',
    'const ready = true;',
    '```',
    '',
    '<script>alert("unsafe")</script>',
  ].join('\n');

  const result = renderMarkdown(source);

  assert.match(result.html, /<h1[^>]*>主标题<\/h1>/);
  assert.match(result.html, /<strong>重点<\/strong>/);
  assert.match(result.html, /<u>强调<\/u>/);
  assert.match(result.html, /<code>行内代码<\/code>/);
  assert.match(result.html, /<a href="https:\/\/example\.com"/);
  assert.match(result.html, /<h2[^>]*>章节<\/h2>/);
  assert.match(result.html, /<blockquote>/);
  assert.match(result.html, /<ul>/);
  assert.match(result.html, /<figure>/);
  assert.doesNotMatch(result.html, /loading="lazy"/);
  assert.match(result.html, /<pre><code class="language-js">/);
  assert.doesNotMatch(result.html, /<script>/);
  assert.match(result.html, /&lt;script&gt;/);
  assert.equal(result.title, '主标题');
  assert.ok(result.plainText.includes('第一项'));
});

test('markdown renderer turns a pasted standalone image URL into an image block', async () => {
  const { renderMarkdown } = await import(
    new URL('src/markdown-renderer.mjs', editorRoot)
  );
  const imageUrl = 'https://mdtuchuang.oss-cn-beijing.aliyuncs.com/img/image-20260904111327785-20260904111355325.png';
  const result = renderMarkdown(`# Nouvel article\n\n${imageUrl})`);

  assert.match(result.html, new RegExp(`<figure><img src="${imageUrl.replaceAll('.', '\\.') }"`));
  assert.doesNotMatch(result.html, new RegExp(`<p>${imageUrl.replaceAll('.', '\\.')}`));
});

test('pasted image URLs are normalized to Markdown without touching code blocks', async () => {
  const { normalizePastedMarkdown } = await import(
    new URL('src/markdown-renderer.mjs', editorRoot)
  );
  const imageUrl = 'https://mdtuchuang.oss-cn-beijing.aliyuncs.com/img/cover.png';
  const source = `正文\n\n${imageUrl})\n\n\`\`\`\n${imageUrl}\n\`\`\``;

  assert.equal(
    normalizePastedMarkdown(source),
    `正文\n\n![](${imageUrl})\n\n\`\`\`\n${imageUrl}\n\`\`\``,
  );
});

test('toolbar formatting preserves selected text while applying markdown syntax', async () => {
  const { formatMarkdownSelection } = await import(
    new URL('src/toolbar-format.mjs', editorRoot)
  );

  assert.equal(
    formatMarkdownSelection({ snippet: '# ', value: '标题内容', start: 0, end: 4 }).replacement,
    '# 标题内容',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '**粗体**', value: '重点内容', start: 0, end: 4 }).replacement,
    '**重点内容**',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '*斜体*', value: '强调内容', start: 0, end: 4 }).replacement,
    '*强调内容*',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '> 引用', value: '第一行\n第二行', start: 0, end: 7 }).replacement,
    '> 第一行\n> 第二行',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '> 引用', value: '> 第一行\n> 第二行', start: 0, end: 15 }).replacement,
    '第一行\n第二行',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '> 引用', value: '>> 第二层', start: 0, end: 7 }).replacement,
    '> 第二层',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '- 列表项', value: '第一项\n第二项', start: 0, end: 7 }).replacement,
    '- 第一项\n- 第二项',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '[链接文字](https://)', value: '查看文档', start: 0, end: 4 }).replacement,
    '[查看文档](https://)',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '**粗体**', value: '**重点内容**', start: 0, end: 8 }).replacement,
    '重点内容',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '*斜体*', value: '*强调内容*', start: 0, end: 6 }).replacement,
    '强调内容',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '`代码`', value: '`const x = 1;`', start: 0, end: 15 }).replacement,
    'const x = 1;',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '- 列表项', value: '- 第一项\n- 第二项', start: 0, end: 11 }).replacement,
    '第一项\n第二项',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '1. 列表项', value: '1. 第一项\n2. 第二项', start: 0, end: 13 }).replacement,
    '第一项\n第二项',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '[链接文字](https://)', value: '[查看文档](https://example.com)', start: 0, end: 27 }).replacement,
    '查看文档',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '<u>下划线</u>', value: '强调文字', start: 0, end: 4 }).replacement,
    '<u>强调文字</u>',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '<u>下划线</u>', value: '<u>强调文字</u>', start: 0, end: 11 }).replacement,
    '强调文字',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '`代码`', value: '``代码``', start: 0, end: 6 }).replacement,
    '代码',
  );
});

test('toolbar keeps inline formatting inside each Markdown block when selection spans lines', async () => {
  const { formatMarkdownSelection } = await import(
    new URL('src/toolbar-format.mjs', editorRoot)
  );
  const value = '一段正文\n\n- 第一项\n- 第二项';

  assert.equal(
    formatMarkdownSelection({ snippet: '*斜体*', value, start: 0, end: value.length }).replacement,
    '*一段正文*\n\n- *第一项*\n- *第二项*',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '<u>下划线</u>', value, start: 0, end: value.length }).replacement,
    '<u>一段正文</u>\n\n- <u>第一项</u>\n- <u>第二项</u>',
  );
  assert.equal(
    formatMarkdownSelection({ snippet: '`代码`', value, start: 0, end: value.length }).replacement,
    '`一段正文`\n\n- `第一项`\n- `第二项`',
  );
});

test('legacy multiline inline markers are repaired without touching fenced code', async () => {
  const { normalizeLegacyMultilineFormatting } = await import(
    new URL('src/toolbar-format.mjs', editorRoot)
  );
  const source = '<u>一段正文\n\n- 第一项\n- 第二项</u>\n\n*另一段正文\n\n- 第三项*\n\n```md\n<u>保留原样\n- 不改</u>\n```';

  assert.equal(
    normalizeLegacyMultilineFormatting(source),
    '<u>一段正文</u>\n\n- <u>第一项</u>\n- <u>第二项</u>\n\n*另一段正文*\n\n- *第三项*\n\n```md\n<u>保留原样\n- 不改</u>\n```',
  );
});

test('editor entry busts the toolbar formatter cache after behavior changes', async () => {
  const [html, app] = await Promise.all([
    readFile(new URL('index.html', editorRoot), 'utf8'),
    readFile(new URL('src/app.mjs', editorRoot), 'utf8'),
  ]);

  assert.match(html, /src="\/src\/app\.mjs\?v=20261227-6"/);
  assert.match(app, /toolbar-format\.mjs\?v=20260904-8/);
});

async function articleHarness() {
  const { runInNewContext } = await import('node:vm');
  const source = await readFile(new URL('src/app.mjs', editorRoot), 'utf8');
  const scope = {
    currentArticleId: 'a', articleList: [], wechatBinding: {}, verifiedDraft: null,
    authState: { enabled: false, authenticated: false },
    syncAction: {}, syncStatus: {}, saveStatus: { classList: { add() {}, remove() {} } },
    documentTitle: { value: 'A' }, themeSelect: { value: 'default' },
    getState: () => scope.local,
    setMarkdownValue(value) { scope.markdown = value; },
    normalizeLegacyMultilineFormatting: value => value,
    applyTheme() {}, captureHistory() {}, render() {}, renderArticleList() {},
    markdownValue: () => 'body', normalizeThemeId: id => id, getTheme: () => ({}),
    runtimeConfig: { settings: { autoSync: true, syncPaused: true } },
    setState() {}, clearTimeout() {}, setTimeout(callback) { scope.timer = callback; },
    draftDialog: {}, $: () => ({}), syncDraft() { scope.calls++; }, calls: 0,
  };
  const functions = [
    'guestMode', 'isReviewArticle', 'hasBlankDraft', 'startBlankArticle', 'loadMarkdown', 'loadArticleWorkspace',
    'cancelArticleTimers', 'beginArticle', 'persistCurrentArticle', 'normalizeBinding', 'applyArticleRecord',
    'reviewPaused', 'articleStatus', 'updateSyncAction', 'markArticleEdited',
    'scheduleSave', 'canAutoSync', 'scheduleAutoSync', 'hasCurrentVerification',
  ];
  const definitions = functions.map(name => {
    const start = source.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    const declaration = source.lastIndexOf('\n', start) + 1;
    return source.slice(declaration, source.indexOf('\n}', start) + 2);
  });
  const state = source.slice(source.indexOf('let articleEpoch'), source.indexOf('function cancelArticleTimers'));
  runInNewContext(state + 'let syncing = false, saveTimer, syncTimer;\n' + definitions.join('\n'), scope);
  return scope;
}

test('article labels distinguish stale review, failed creates, remote writes and verified drafts', async () => {
  const app = await articleHarness();
  for (const status of ['reviewing', 'synced', 'verified', 'pending']) {
    app.wechatBinding = app.normalizeBinding({ status, paused: true, reviewPaused: true, syncedAt: 1 });
    app.updateSyncAction();
    assert.equal(app.syncStatus.textContent, '未同步');
    assert.equal(app.reviewPaused(), false);
    assert.equal(app.wechatBinding.syncedAt, undefined);
  }
  assert.equal(app.articleStatus(app.normalizeBinding({ status: 'sync-failed' })), '同步失败');
  app.wechatBinding = app.normalizeBinding({ mediaId: 'm', status: 'synced' });
  assert.equal(app.articleStatus(app.wechatBinding), '已写入 · 待核对');
  app.markArticleEdited();
  assert.equal(app.syncStatus.textContent, '待同步');
  assert.equal(app.canAutoSync(), false);
  app.wechatBinding = app.normalizeBinding({ mediaId: 'm', status: 'reviewing' });
  app.markArticleEdited();
  assert.equal(app.reviewPaused(), true);
  assert.equal(app.wechatBinding.resumeStatus, 'pending');
});

test('blank articles never inherit another cached body or review on switch or reload', async () => {
  const app = await articleHarness();
  app.local = {
    articleId: 'a', markdown: 'previous', savedAt: 2000,
    wechat: { mediaId: 'old', status: 'reviewing', reviewPaused: true },
  };
  const blank = { id: 'b', markdown: '', updatedAt: new Date(1000).toISOString(),
    wechat: { status: 'reviewing', paused: true } };
  for (const preserveLocalIfNewer of [false, true]) {
    app.applyArticleRecord(blank, { preserveLocalIfNewer });
    assert.equal(app.markdown, '');
    assert.equal(app.wechatBinding.mediaId, null);
    assert.equal(app.syncStatus.textContent, '未同步');
  }
  app.local.articleId = 'b';
  app.applyArticleRecord(blank, { preserveLocalIfNewer: true });
  assert.equal(app.markdown, 'previous');
  assert.equal(app.syncStatus.textContent, '未同步');
  assert.equal(app.canAutoSync(), false);
});

test('verification belongs to one article, media ID and edit version', async () => {
  const app = await articleHarness();
  app.wechatBinding = { mediaId: 'm', status: 'verified', reviewPaused: false };
  app.verifiedDraft = { articleId: 'a', mediaId: 'm', version: 0 };
  assert.equal(app.hasCurrentVerification(), true);
  app.updateSyncAction();
  assert.equal(app.syncStatus.textContent, '微信草稿已核对');
  app.markArticleEdited();
  assert.equal(app.hasCurrentVerification(), false);
  assert.equal(app.verifiedDraft, null);
  assert.equal(app.canAutoSync(), true);
  app.scheduleAutoSync();
  const staleSync = app.timer;
  app.scheduleSave();
  const staleSave = app.timer;
  app.beginArticle('b');
  app.beginArticle('a');
  staleSync();
  await staleSave();
  assert.equal(app.calls, 0);
  assert.equal(app.timer, staleSave);
});

test('first saves serialize and late responses cannot replace a new article', async () => {
  const app = await articleHarness();
  app.beginArticle(null);
  const requests = [];
  app.apiFetch = async (path, options) => {
    requests.push([options.method, path]);
    return { article: { id: 'first' } };
  };
  await Promise.all([app.persistCurrentArticle(), app.persistCurrentArticle()]);
  assert.deepEqual(requests, [['POST', '/api/articles'], ['PUT', '/api/articles/first']]);
  let finish;
  app.apiFetch = () => new Promise(resolve => { finish = resolve; });
  const pending = app.persistCurrentArticle();
  await Promise.resolve();
  app.beginArticle('second');
  finish({ article: { id: 'first' } });
  assert.equal(await pending, null);
  assert.equal(app.currentArticleId, 'second');
});


test('returning home skips reviewed articles from cache and server without creating empty records', async () => {
  const app = await articleHarness();
  const wechat = { mediaId: 'm', status: 'reviewing', cover: { name: 'old.jpg' } };
  const article = { id: 'a', title: '旧标题', markdown: '旧正文', wechat };
  app.local = { articleId: article.id, ...article };
  app.loadMarkdown();
  assert.equal(app.currentArticleId, null);
  assert.equal(app.markdown, '');
  assert.equal(app.documentTitle.value, '');
  assert.equal(app.wechatBinding.cover, undefined);
  const requests = [];
  app.apiFetch = async (path, options) => {
    requests.push(options?.method || 'GET');
    return { articles: [article] };
  };
  app.local = undefined;
  await app.loadArticleWorkspace();
  assert.equal(app.currentArticleId, null);
  assert.equal(app.articleList.length, 1);
  assert.deepEqual(requests, ['GET']);
  app.applyArticleRecord(article);
  assert.equal(app.reviewPaused(), true);
  assert.equal(app.markdown, '旧正文');
  article.wechat = { mediaId: 'm', reviewPaused: false, status: 'pending' };
  await app.loadArticleWorkspace();
  assert.equal(app.currentArticleId, 'a');
  assert.equal(app.reviewPaused(), false);
});

test('guest autosave stays in the browser even with a previously saved article ID', async () => {
  const app = await articleHarness();
  app.authState.enabled = true;
  let requests = 0;
  app.apiFetch = async () => { requests++; };
  app.setState = () => true;
  await app.persistCurrentArticle();
  assert.equal(requests, 0);
  assert.match(app.saveStatus.textContent, /已存本机/);
});
