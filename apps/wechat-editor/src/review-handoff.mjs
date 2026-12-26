// Only a successful draft/get response is evidence that the remote draft exists.
export async function verifyReviewDraft({ mediaId, index = 0, expected, fetchDraft } = {}) {
  if (!mediaId) {
    return { status: 'not-created', message: '尚未创建微信草稿。请先点击“同步到公众号”。' };
  }
  try {
    const result = await fetchDraft(mediaId);
    const item = result?.draft?.news_item?.[index];
    if (!item || typeof item.content !== 'string' || !item.content.trim()) {
      return { status: 'unverified', message: '微信未返回对应的图文正文，当前无法确认草稿。请打开微信公众平台核对。' };
    }
    if (expected) {
      const differences = [];
      if (item.title !== expected.title) differences.push('标题');
      if (item.thumb_media_id !== expected.thumb_media_id) differences.push('封面');
      const text = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+|&nbsp;/g, '');
      if (text(item.content) !== text(expected.content)) differences.push('正文文字');
      if (differences.length) {
        return { status: 'mismatch', message: '请在公众号草稿箱核对' + differences.join('、') + '。' };
      }
    }
    return {
      status: 'verified',
      remoteTitle: String(item.title || ''),
      message: '微信已返回草稿，已确认远端存在。请到公众号草稿箱核对标题、正文和封面；本次查询不代表当前本机修改已全部同步。',
    };
  } catch (error) {
    return { status: 'unverified', message: `微信草稿核对失败：${error.message || '请求失败'}。当前无法确认远端状态，请打开微信公众平台核对。` };
  }
}
