import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { coverChoices } from '../apps/wechat-editor/src/cover-selection.mjs';
import { renderMarkdown } from '../apps/wechat-editor/src/markdown-renderer.mjs';
import { inlineWechatHtml } from '../apps/wechat-editor/src/wechat-html.mjs';

test('the tutorial diagram previews and uploads from the bundle, with no general local file access', async () => {
  const { createWeChatClient } = await import('../apps/wechat-editor/src/server/wechat-client.mjs');
  const root = new URL('../apps/wechat-editor/', import.meta.url);
  const sampleCover = 'cubesandbox';
  const sampleImage = '/assets/covers/cubesandbox.jpg';
  const markdown = (await readFile(new URL('fixtures/theme-preview.md', root), 'utf8')).trimEnd();
  const app = await readFile(new URL('src/app.mjs', root), 'utf8');
  assert.ok(app.includes('const DEFAULT_MARKDOWN = `' + markdown.replaceAll('`', '\\`') + '`;'));
  const { html, title } = renderMarkdown(markdown);
  const content = inlineWechatHtml(html);
  assert.equal(coverChoices(title, markdown)[0], sampleCover);
  assert.ok(!coverChoices(title, '其他文章').includes(sampleCover));

  const hosted = 'https://mmbiz.qpic.cn/diagram';
  const calls = [];
  const client = createWeChatClient({
    appId: 'mock', appSecret: crypto.randomUUID(),
    imageFetch() { throw new Error('Unexpected external download'); },
    async fetchImpl(url, options) {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path === '/cgi-bin/token') return Response.json({ access_token: crypto.randomUUID() });
      if (path === '/cgi-bin/media/uploadimg') {
        const image = options.body.get('media');
        assert.equal(image.type, 'image/jpeg');
        const expected = await readFile(new URL('.' + sampleImage, root));
        assert.deepEqual(Buffer.from(await image.arrayBuffer()), expected);
        return Response.json({ url: hosted });
      }
      const [article] = JSON.parse(options.body).articles;
      assert.equal(article.content, content.replace(sampleImage, hosted));
      return Response.json({ media_id: 'sample' });
    },
  });
  const inspection = await client.inspectImages(content);
  assert.equal(inspection.readyCount, 1);
  assert.equal(inspection.images[0].source, sampleImage);
  await client.addDraft({ title, content });
  const previous = content.replace(sampleImage, '/assets/covers/draft-architecture.jpg');
  assert.equal((await client.inspectImages(previous)).readyCount, 1);
  assert.equal(coverChoices(title, markdown.replace(sampleImage, '/assets/covers/draft-architecture.jpg'))[0], 'draft-architecture');
  const bad = content.replace(sampleImage, '/assets/covers/../other.jpg');
  assert.equal((await client.inspectImages(bad)).invalidCount, 1);
  await assert.rejects(client.addDraft({ title, content: bad }), { code: 'IMAGE_URL_UNSUPPORTED' });
  assert.deepEqual(calls, ['/cgi-bin/token', '/cgi-bin/media/uploadimg', '/cgi-bin/draft/add']);
});

test('wechat client inspects image URLs with deduplication and actionable statuses', async () => {
  const { createWeChatClient } = await import('../apps/wechat-editor/src/server/wechat-client.mjs');
  const calls = [];
  const readyUrl = 'https://mdtuchuang.oss-cn-beijing.aliyuncs.com/img/ready.png';
  const hostedUrl = 'https://mmbiz.qpic.cn/mmbiz_png/demo/hero/0';
  const missingUrl = 'https://cdn.example.com/missing.jpg';
  const unsupportedUrl = 'https://cdn.example.com/file.gif';
  const fetchMock = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === readyUrl) return new Response(null, { status: 200, headers: { 'content-type': 'image/png', 'content-length': '1024' } });
    if (String(url) === missingUrl) return new Response(null, { status: 404 });
    if (String(url) === unsupportedUrl) return new Response(null, { status: 200, headers: { 'content-type': 'image/gif', 'content-length': '1024' } });
    throw new Error(`unexpected URL ${url}`);
  };
  const client = createWeChatClient({ appId: 'wx-test', appSecret: 'secret-test', fetchImpl: fetchMock });
  const html = [
    `<p><img src="${readyUrl}"><img src="${readyUrl}"></p>`,
    `<p><img src="${hostedUrl}"><img src="/assets/editorial-cover.svg"></p>`,
    `<p><img src="${missingUrl}"><img src="${unsupportedUrl}"></p>`,
  ].join('');

  const result = await client.inspectImages(html);

  assert.equal(result.count, 6);
  assert.equal(result.uniqueCount, 5);
  assert.deepEqual(result.images.map((image) => image.status), [
    'ready', 'already-hosted', 'invalid', 'unreachable', 'unsupported',
  ]);
  assert.equal(calls.filter(({ url }) => url === readyUrl).length, 1);
  assert.equal(result.invalidCount, 3);
  assert.equal(result.readyCount, 2);
});

test('wechat client retries transient image upload failures twice before returning a readable error', async () => {
  const { createWeChatClient } = await import('../apps/wechat-editor/src/server/wechat-client.mjs');
  const source = 'https://cdn.example.com/retry.png';
  let imageReads = 0;
  const fetchMock = async (url) => {
    if (String(url).includes('/cgi-bin/token')) return new Response(JSON.stringify({ access_token: 'token-1', expires_in: 7200 }), { status: 200 });
    if (String(url) === source) {
      imageReads += 1;
      return new Response(null, { status: 503 });
    }
    throw new Error(`unexpected URL ${url}`);
  };
  const client = createWeChatClient({ appId: 'wx-test', appSecret: 'secret-test', fetchImpl: fetchMock });

  await assert.rejects(
    client.addDraft({ title: '带图', content: `<p><img src="${source}"></p>` }),
    (error) => error.code === 'IMAGE_FETCH_FAILED',
  );
  assert.equal(imageReads, 3);
});
