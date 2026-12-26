import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../apps/wechat-editor/src/markdown-renderer.mjs';
import { renderArticle } from '../apps/wechat-editor/src/server/render-service.mjs';
import { toRuntimeTheme } from '../apps/wechat-editor/src/theme-schema.mjs';
import { inlineWechatHtml } from '../apps/wechat-editor/src/wechat-html.mjs';

const markdown = '# 标题\n\n## 章节\n\n### 小节\n\n正文 **强调** [链接](https://example.org) 和 `代码`\n\n> 引用\n\n---\n\n![图](https://example.org/a.jpg)';
const raw = renderMarkdown(markdown).html;
const themes = {};
for (const id of ['clear-reading', 'editorial-green', 'tech-blue']) {
  const file = new URL(`../apps/wechat-editor/themes/${id}.json`, import.meta.url);
  themes[id] = toRuntimeTheme(JSON.parse(await readFile(file, 'utf8')));
}

test('built-in layouts carry heading, paragraph, quote and rule styling into standalone HTML', () => {
  const clear = inlineWechatHtml(raw, themes['clear-reading']);
  assert.match(clear, /<h2 style="[^"]*border-left:4px solid #176b5b/);
  assert.match(clear, /<p style="[^"]*line-height:1.8/);
  assert.match(clear, /<blockquote style="[^"]*border-left:3px/);
  assert.match(clear, /<hr style="[^"]*border-top:1px solid/);
  const green = inlineWechatHtml(raw, themes['editorial-green']);
  assert.match(green, /<h2 style="[^"]*text-align:center/);
  assert.match(green, /<p style="[^"]*line-height:1.95[^"]*Songti SC/);
  assert.match(green, /<blockquote style="[^"]*border-bottom:1px/);
  assert.match(green, /<hr style="[^"]*width:48px/);
  const blue = inlineWechatHtml(raw, themes['tech-blue']);
  assert.match(blue, /<h2 style="[^"]*background:#edf4f9/);
  assert.match(blue, /<p style="[^"]*line-height:1.7/);
  assert.match(blue, /<blockquote style="[^"]*border:1px solid #8fb7d1/);
  assert.match(blue, /<hr style="[^"]*dashed/);
});

test('copying server-rendered articles after switching themes clears previous inline colors and image radii', () => {
  const custom = toRuntimeTheme({ id: 'custom-ink', primary: '#663399', imageRadius: 12,
    components: { heading2: { style: 'left-border', borderWidth: 7 } } });
  assert.match(inlineWechatHtml(raw, custom), /border-left:7px solid #663399/);
  const choices = [...Object.values(themes), custom];
  for (const theme of choices) {
    const { html } = renderArticle({ markdown, theme });
    for (const next of choices) {
      assert.equal(inlineWechatHtml(html, next), inlineWechatHtml(raw, next));
    }
  }
});
