import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import ipaddr from 'ipaddr.js';

export async function publicImageAddress(url, resolve = lookup) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) throw new Error('请使用 HTTPS 公网图片。');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const result = await resolve(host, { family: 4 });
  const address = ipaddr.process(result.address);
  if (address.kind() !== 'ipv4' || address.range() !== 'unicast' || address.match([ipaddr.parse('100.100.0.0'), 16])) {
    throw new Error('图片地址必须使用公网 IP。');
  }
  return result.address;
}

// Resolve once per hop and pin the approved address while keeping TLS hostname checks.
export async function fetchPublicImage(source, { method = 'GET' } = {}, redirects = 3) {
  const url = new URL(source);
  const address = await publicImageAddress(url);
  const response = await new Promise((resolve, reject) => {
    const req = request(url, {
      method, family: 4, agent: false, signal: AbortSignal.timeout(12000),
      lookup: (host, options, done) => done(null, address, 4),
    }, resolve);
    req.on('error', reject);
    req.end();
  });
  const status = response.statusCode;
  const headers = new Headers(response.headers);
  if (status >= 300 && status < 400 && headers.has('location') && redirects > 0) {
    response.destroy();
    return fetchPublicImage(new URL(headers.get('location'), url), { method }, redirects - 1);
  }
  if (method === 'HEAD' || status !== 200) {
    response.destroy();
    return { ok: status === 200, status, headers };
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response) {
    length += chunk.length;
    if (length > 10 * 1024 * 1024) throw new Error('正文图片超过 10 MB。');
    chunks.push(chunk);
  }
  return new Response(Buffer.concat(chunks), { status, headers });
}
