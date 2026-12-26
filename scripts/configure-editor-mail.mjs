import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { mkdir, rename, writeFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { defaultDirectory } from '../apps/wechat-editor/src/server/config-store.mjs';
import { validateEmail } from '../apps/wechat-editor/src/server/auth/user-store.mjs';
import { directMailHosts, directMailTransport } from '../apps/wechat-editor/src/server/email/mailer.mjs';

async function configure() {
  const directory = defaultDirectory();
  const path = join(directory, 'direct-mail.json');
  if (process.argv[2] === '--disable') {
    await rm(path, { force: true });
    console.log('已移除邮件设置，重启服务后生效。');
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error();
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  let smtp;
  try {
    const region = (await rl.question('阿里云发信区域（' + Object.keys(directMailHosts).join(' / ') + '，默认杭州）> ')).trim() || '杭州';
    const from = validateEmail(await rl.question('阿里云邮件推送发信地址 > '));
    process.stdout.write('该地址的 SMTP 密码（输入隐藏）> ');
    hidden = true;
    const password = await rl.question('');
    process.stdout.write('\n');
    smtp = { region, from, password };
  } finally {
    rl.close();
  }
  await directMailTransport(smtp).verify();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = path + '.' + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify(smtp), { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log('SMTP 身份验证通过。重启服务后开放邮箱验证码登录和首次注册。');
}

configure().catch(() => {
  console.error('设置失败。请在交互终端核对区域、发信地址、SMTP 密码和目录权限。');
  process.exitCode = 1;
});
