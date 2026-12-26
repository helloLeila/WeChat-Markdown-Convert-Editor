import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("user store hashes passwords and activates a verified email account", async () => {
  const { createUserStore } = await import("../apps/wechat-editor/src/server/auth/user-store.mjs");
  const directory = await mkdtemp(join(tmpdir(), "open-wechat-users-"));
  try {
    const store = createUserStore({ directory });
    await store.createPending({ email: "author@example.com", password: "correct horse battery staple" });
    assert.equal(await store.verifyCredentials("author@example.com", "correct horse battery staple"), null);
    const activated = await store.activate("author@example.com");
    assert.equal(activated.email, "author@example.com");
    assert.equal((await store.verifyCredentials("author@example.com", "correct horse battery staple")).email, "author@example.com");
    assert.equal(await store.verifyCredentials("author@example.com", "wrong"), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("verification store expires codes and limits attempts", async () => {
  const { createVerificationStore } = await import("../apps/wechat-editor/src/server/auth/email-verification.mjs");
  const directory = await mkdtemp(join(tmpdir(), "open-wechat-codes-"));
  try {
    let clock = 1000;
    const store = createVerificationStore({ directory, codeGenerator: () => "123456", ttlMs: 1000, maxAttempts: 2, now: () => clock });
    const issued = await store.issue("author@example.com");
    assert.equal(issued.code, "123456");
    assert.equal((await store.verify("author@example.com", "000000")).ok, false);
    assert.equal((await store.verify("author@example.com", "123456")).ok, true);
    const second = await store.issue("expired@example.com");
    assert.equal(second.code, "123456");
    clock += 1001;
    assert.equal((await store.verify("expired@example.com", "123456")).code, "CODE_EXPIRED");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("mailer can send verification messages through a configured HTTP mail gateway", async () => {
  const { createMailer } = await import("../apps/wechat-editor/src/server/email/mailer.mjs");
  const calls = [];
  const mailer = createMailer({
    sendUrl: "https://mail-gateway.example/send",
    sendToken: "gateway-token",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({ ok: true }), { status: 202 });
    },
  });
  const result = await mailer.sendVerificationCode({ email: "author@example.com", code: "123456", expiresAt: 123 });
  assert.equal(result.sent, true);
  assert.equal(calls[0].url, "https://mail-gateway.example/send");
  assert.match(calls[0].options.headers.authorization, /gateway-token/);
  assert.match(calls[0].options.body, /123456/);
});

test('DirectMail uses verified TLS, single envelope recipient and explicit login purpose', async () => {
  const { createMailer } = await import('../apps/wechat-editor/src/server/email/mailer.mjs');
  const smtp = { region: '杭州', from: 'sender@example.org', password: crypto.randomUUID() };
  const messages = [];
  const mailer = createMailer({
    smtp,
    createTransport(options) {
      assert.equal(options.host, 'smtpdm.aliyun.com');
      assert.equal(options.port, 465);
      assert.equal(options.secure, true);
      assert.equal(options.tls.rejectUnauthorized, true);
      assert.equal(options.auth.user, smtp.from);
      return {
        async sendMail(message) {
          messages.push(message);
          return { accepted: [message.to] };
        },
      };
    },
  });
  const email = 'writer@example.org';
  await mailer.sendVerificationCode({ email, code: '123456', purpose: '登录' });
  assert.deepEqual(messages[0].envelope, { from: smtp.from, to: [email] });
  assert.match(messages[0].text, /登录验证码/);
});

test('normal workspaces ignore global WeChat credentials and reject non-public image destinations', async t => {
  const { createConfigStore } = await import('../apps/wechat-editor/src/server/config-store.mjs');
  const { publicImageAddress } = await import('../apps/wechat-editor/src/server/media/public-image.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'config-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const environment = process.env;
  try {
    process.env = { ...environment, WECHAT_APP_ID: 'test-id', WECHAT_APP_SECRET: crypto.randomUUID() };
    const store = createConfigStore({ directory, ownerId: 'user-test' });
    assert.deepEqual((await store.getPublicConfig()).credentials, { appId: '', secretConfigured: false });
  } finally {
    process.env = environment;
  }
  for (const address of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '100.100.100.200', '::1']) {
    await assert.rejects(publicImageAddress(new URL('https://example.org'), async () => ({ address })));
  }
});
