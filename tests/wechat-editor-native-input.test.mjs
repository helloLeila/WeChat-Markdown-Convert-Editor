import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('editor uses native Markdown input with the article preview open by default', async () => {
  const html = await readFile(new URL('../apps/wechat-editor/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../apps/wechat-editor/src/app.mjs', import.meta.url), 'utf8');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(html, /<textarea[^>]*id="markdown-input"/);
  assert.doesNotMatch(html, /id="markdown-editor"|editor-fallback-note|CodeMirror/);
  assert.doesNotMatch(html, /id="canvas-panel"[^>]*\bhidden/);
  assert.doesNotMatch(app, /mountCodeMirror|editorAdapter|dist\/editor\.js|classList\.add\('preview-collapsed'\)/);
  assert.match(app, /input\.setRangeText\(replacement, start, end, 'select'\)/);
  assert.match(app, /replaceMarkdownSelection\(formatted\)/);
  assert.equal(Object.keys(pkg.dependencies).some(name => /codemirror/i.test(name)), false);
});
