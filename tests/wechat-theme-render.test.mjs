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

test('levels four through six start new blocks and keep their styles in the preview and draft', () => {
  const source = '# 主标题\n正文\n#### 清单和文档怎么读\n\n- 列表项\n  ##### **示例**\n###### 说明\n### 下一节';
  const rendered = renderMarkdown(source);
  assert.equal(rendered.title, '主标题');
  assert.doesNotMatch(rendered.plainText, /#/);
  assert.equal(rendered.html, [
    '<h1>主标题</h1>', '<p>正文</p>', '<h4>清单和文档怎么读</h4>',
    '<ul><li>列表项</li></ul>', '<h5><strong>示例</strong></h5>', '<h6>说明</h6>', '<h3>下一节</h3>',
  ].join('\n'));
  for (const theme of Object.values(themes)) {
    const { html } = renderArticle({ markdown: source, theme });
    assert.equal(html, inlineWechatHtml(rendered.html, theme));
    assert.deepEqual([...html.matchAll(/<h([456]) style="[^"]*font-size:\d+px[^"]*font-weight:\d+/g)].map(match => match[1]), ['4', '5', '6']);
  }
});

test('hashes in fenced code, text without a separator and seven hashes stay literal', () => {
  const source = '```\n#### 原样代码\n```\n####标签\n####### 普通文本';
  assert.equal(renderMarkdown(source).html, '<pre><code>#### 原样代码</code></pre>\n<p>####标签<br>####### 普通文本</p>');
});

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
