import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function createVerificationStore({
  ttlMs = 600000, maxAttempts = 5, codeGenerator = () => randomInt(100000, 1000000), now = Date.now,
} = {}) {
  // Codes share the single server process's session lifetime. Consume before any await.
  const records = new Map();
  const key = randomBytes(32);
  const digest = (id, code) => createHmac('sha256', key).update(id + ':' + code).digest();
  return {
    issue(id) {
      for (const [name, entry] of records) if (entry.expiresAt <= now()) records.delete(name);
      const code = String(codeGenerator()).padStart(6, '0');
      const expiresAt = now() + ttlMs;
      records.set(id, { hash: digest(id, code), attempts: 0, expiresAt });
      return { code, expiresAt };
    },
    revoke(id) {
      records.delete(id);
    },
    verify(id, code) {
      const record = records.get(id);
      if (!record) return { ok: false, code: 'CODE_NOT_FOUND' };
      if (record.expiresAt <= now()) {
        records.delete(id);
        return { ok: false, code: 'CODE_EXPIRED' };
      }
      if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !timingSafeEqual(record.hash, digest(id, code))) {
        record.attempts++;
        if (record.attempts >= maxAttempts) {
          records.delete(id);
          return { ok: false, code: 'CODE_ATTEMPTS_EXCEEDED' };
        }
        return { ok: false, code: 'CODE_INVALID' };
      }
      records.delete(id);
      return { ok: true };
    },
  };
}

// Reserve before sending. Failed or uncertain deliveries count against the budget.
export function createMailQuota({ directory, limit = 100, now = Date.now }) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('邮件发送上限需为正整数。');
  const path = join(directory, 'mail-quota.json');
  let queue = Promise.resolve();
  async function reserve() {
    let deliveries = [];
    try {
      deliveries = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const timestamp = now();
    deliveries = deliveries.filter(time => time > timestamp - 86400000);
    if (deliveries.length >= limit) {
      throw Object.assign(new Error('今日验证码发送已达上限，请稍后再试。'), { status: 429 });
    }
    deliveries.push(timestamp);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temp = path + '.' + process.pid + '.tmp';
    await writeFile(temp, JSON.stringify(deliveries), { mode: 0o600 });
    await rename(temp, path);
  }
  return () => {
    const result = queue.then(reserve);
    queue = result.catch(() => {});
    return result;
  };
}
