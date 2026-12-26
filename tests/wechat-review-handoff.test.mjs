import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyReviewDraft } from '../apps/wechat-editor/src/review-handoff.mjs';

test('review without a media id never queries WeChat or claims a draft was created', async () => {
  const result = await verifyReviewDraft({ fetchDraft: () => { throw new Error('must not call'); } });
  assert.equal(result.status, 'not-created');
  assert.match(result.message, /尚未创建/);
});

test('review confirms remote existence only from the bound draft index', async () => {
  let requested;
  const result = await verifyReviewDraft({ mediaId: 'draft-mock', index: 1, fetchDraft: async id => {
    requested = id;
    return { draft: { news_item: [{ title: '其他图文', content: '<p>其他</p>' }, { title: '远端标题', content: '<p>远端正文</p>' }] } };
  } });
  assert.equal(requested, 'draft-mock');
  assert.equal(result.status, 'verified');
  assert.equal(result.remoteTitle, '远端标题');
  assert.match(result.message, /不代表当前本机修改已全部同步/);
});

test('review never treats a missing or malformed draft as verified', async () => {
  for (const draft of [{}, { news_item: [] }, { news_item: [{ title: '无正文' }] }, { news_item: [{ content: '' }] }]) {
    const result = await verifyReviewDraft({ mediaId: 'draft-mock', fetchDraft: async () => ({ draft }) });
    assert.equal(result.status, 'unverified');
  }
});

test('review reports API failure without claiming success', async () => {
  const result = await verifyReviewDraft({ mediaId: 'draft-mock', fetchDraft: async () => { throw new Error('IP 白名单校验失败'); } });
  assert.equal(result.status, 'unverified');
  assert.match(result.message, /IP 白名单校验失败/);
});

test('review handoff exposes a safe platform link and keeps entry under explicit control', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../apps/wechat-editor/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="review-handoff-dialog"/);
  assert.match(html, /id="review-platform-link"[^>]*href="https:\/\/mp\.weixin\.qq\.com\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /data-action="confirm-review"/);
});

test('written draft verification flags changed content and cover', async () => {
  const { verifyReviewDraft } = await import('../apps/wechat-editor/src/review-handoff.mjs');
  const result = await verifyReviewDraft({
    mediaId: 'mock',
    expected: { title: '标题', content: '<p>新正文</p>', thumb_media_id: 'new' },
    fetchDraft: async () => ({ draft: { news_item: [{ title: '标题', content: '旧正文', thumb_media_id: 'old' }] } }),
  });
  assert.equal(result.status, 'mismatch');
  assert.match(result.message, /封面、正文文字/);
});
