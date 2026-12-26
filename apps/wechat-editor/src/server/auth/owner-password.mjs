import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { passwordMatches, passwordRecord } from './user-store.mjs';

async function read(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function save(path, value) {
  const temporary = path + '.' + randomBytes(8).toString('hex');
  await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  await rename(temporary, path);
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function ownerPassword(directory, username) {
  const passwordPath = join(directory, 'owner-password.json');
  const recoveryPath = join(directory, 'owner-recovery.json');
  return {
    async matches(value, fallback) {
      const record = await read(passwordPath);
      if (!record || record.username !== username) return fallback();
      return passwordMatches(value, record.hash);
    },
    async issue() {
      const code = randomBytes(24).toString('base64url');
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await save(recoveryPath, { username, digest: digest(code), expires: Date.now() + 600000 });
      return code;
    },
    async replace(password, recoveryCode) {
      if (password.length < 16 || password.length > 256) {
        throw Object.assign(new Error('固定账号密码需要 16 至 256 个字符。'), { status: 400 });
      }
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (recoveryCode !== undefined) {
        const record = await read(recoveryPath);
        if (!record || record.username !== username || record.expires <= Date.now() || record.digest !== digest(recoveryCode)) {
          throw Object.assign(new Error('恢复码无效或已过期。'), { status: 400 });
        }
      }
      const hash = await passwordRecord(password);
      await save(recoveryPath, null);
      await save(passwordPath, { username, hash });
    },
  };
}
