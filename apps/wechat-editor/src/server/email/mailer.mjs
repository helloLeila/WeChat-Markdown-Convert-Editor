import nodemailer from 'nodemailer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateEmail } from '../auth/user-store.mjs';

export const directMailHosts = {
  '杭州': 'smtpdm.aliyun.com',
  '新加坡': 'smtpdm-ap-southeast-1.aliyuncs.com',
  '美国': 'smtpdm-us-east-1.aliyuncs.com',
  '德国': 'smtpdm-eu-central-1.aliyuncs.com',
};

export function readMailSettings(directory) {
  try {
    const data = JSON.parse(readFileSync(join(directory, 'direct-mail.json'), 'utf8'));
    if (!data?.region || !data?.from || !data?.password) return null;
    return data;
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('邮件设置无法加载，请检查配置文件。');
    return null;
  }
}

export function directMailTransport({ region, from, password }, createTransport = nodemailer.createTransport) {
  const host = directMailHosts[region];
  if (!Object.hasOwn(directMailHosts, region) || !password) throw new Error('请检查发信区域及 SMTP 配置。');
  return createTransport({
    host, port: 465, secure: true,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: host },
    auth: { user: validateEmail(from), pass: password },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true, maxRecipients: 1,
    logger: false, debug: false,
  });
}

export function createMailer({
  send, sendVerificationCode, fetchImpl = globalThis.fetch,
  sendUrl = process.env.MAIL_SEND_URL || '', sendToken = process.env.MAIL_SEND_TOKEN || '',
  enabled = ['true', '1'].includes(process.env.MAIL_ENABLED), to = process.env.MAIL_ALERT_TO || '',
  verificationFrom = process.env.MAIL_VERIFICATION_FROM || process.env.MAIL_FROM || '',
  smtp, createTransport,
} = {}) {
  const client = smtp && directMailTransport(smtp, createTransport);
  const sendSmtp = client && (async message => {
    const recipient = validateEmail(message.to);
    const result = await client.sendMail({
      ...message, from: smtp.from, to: recipient, envelope: { from: smtp.from, to: [recipient] },
    });
    if (result.accepted?.length !== 1) throw new Error('邮件投递失败。');
  });
  const transport = send || sendSmtp || (sendUrl && fetchImpl ? async (message) => {
    const endpoint = new URL(sendUrl);
    if (endpoint.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)) {
      throw new Error('邮件网关需要 HTTPS。');
    }
    const response = await fetchImpl(sendUrl, {
      redirect: 'error', signal: AbortSignal.timeout(15000),
      method: "POST",
      headers: { "content-type": "application/json", ...(sendToken ? { authorization: `Bearer ${sendToken}` } : {}) },
      body: JSON.stringify({ from: verificationFrom || undefined, ...message }),
    });
    if (!response.ok) throw Object.assign(new Error(`邮件网关请求失败（HTTP ${response.status}）`), { code: "MAIL_SEND_FAILED", status: 502 });
  } : null);
  const transportEnabled = Boolean(enabled || transport);
  return {
    canVerify: Boolean(sendVerificationCode || transport),
    enabled: Boolean(transportEnabled && to),
    async sendSyncFailure({ articleId, taskId, message, attempts } = {}) {
      if (!transportEnabled || !to) return { sent: false, skipped: true };
      if (typeof transport !== "function") return { sent: false, skipped: true, reason: "MAIL_TRANSPORT_NOT_CONFIGURED" };
      await transport({
        to,
        subject: `[公众号编辑器] 同步失败已暂停 · ${articleId}`,
        text: `文章 ${articleId} 的同步任务 ${taskId} 已失败 ${attempts} 次并暂停自动同步。\n\n错误：${message}`,
      });
      return { sent: true };
    },
    async sendVerificationCode({ email, code, expiresAt, purpose = "注册" } = {}) {
      if (typeof sendVerificationCode === "function") {
        await sendVerificationCode({ email, code, expiresAt });
        return { sent: true };
      }
      if (typeof transport !== "function") return { sent: false, skipped: true, reason: "MAIL_TRANSPORT_NOT_CONFIGURED" };
      await transport({
        to: validateEmail(email),
        subject: "公众号编辑器邮箱验证码",
        text: `你的${purpose}验证码是：${code}\n验证码将在 10 分钟后失效，请勿转发。如非本人操作，请忽略此邮件。`,
      });
      return { sent: true };
    },
  };
}
