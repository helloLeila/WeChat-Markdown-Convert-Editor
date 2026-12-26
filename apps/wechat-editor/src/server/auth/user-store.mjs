import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const scrypt = promisify(scryptCallback);
const USERS_FILE = "users.json";

function normalizeLogin(value) {
  return String(value || "").trim().toLowerCase();
}

export function validateEmail(value) {
  const email = normalizeLogin(value);
  const [local, domain] = email.split("@");
  if (typeof value !== "string" || email.length > 254 || !/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]+$/.test(email)
      || local.startsWith(".") || local.endsWith(".") || email.includes("..") || !domain.includes(".")
      || domain.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw Object.assign(new Error("邮箱格式不正确。"), { code: "EMAIL_INVALID", status: 400 });
  }
  return email;
}

function loginName(user) {
  return user.username ?? user.email;
}

async function passwordRecord(password) {
  const value = String(password || "");
  if (value.length < 12 || value.length > 256) throw Object.assign(new Error("密码需要 12 至 256 个字符。"), { code: "PASSWORD_WEAK", status: 400 });
  const salt = randomBytes(16);
  const derived = await scrypt(value, salt, 64);
  return `scrypt:${salt.toString("base64url")}:${Buffer.from(derived).toString("base64url")}`;
}

async function passwordMatches(password, record) {
  const [algorithm, saltText, hashText] = String(record || "").split(":");
  if (algorithm !== "scrypt" || !saltText || !hashText) return false;
  const expected = Buffer.from(hashText, "base64url");
  const actual = Buffer.from(await scrypt(String(password || ""), Buffer.from(saltText, "base64url"), expected.length));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function readUsers(path) {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8"));
    if (!Array.isArray(parsed)) throw new Error("账号数据格式异常。");
    return parsed;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeUsers(path, users) {
  await mkdir(join(path, ".."), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(users, null, 2)}\n`, { mode: 0o600 });
  await chmod(temp, 0o600);
  await rename(temp, path);
  await chmod(path, 0o600);
}

function publicUser(user) {
  if (!user) return null;
  const { passwordHash, ...safe } = user;
  return safe;
}

export function createUserStore({ directory } = {}) {
  if (!directory) throw new Error("用户存储需要配置 directory");
  const path = join(directory, USERS_FILE);
  let lock = Promise.resolve();

  async function serial(operation) {
    const result = lock.then(operation, operation);
    lock = result.catch(() => {});
    return result;
  }

  return {
    async summary() {
      const users = await readUsers(path);
      return {
        active: users.filter(user => user.status === "active").length,
        pending: users.filter(user => user.status === "pending").length,
      };
    },
    async createMembers(members, ownerName) {
      return serial(async () => {
        const users = await readUsers(path);
        const taken = new Set([normalizeLogin(ownerName), ...users.map(loginName)]);
        const created = [];
        for (const member of members) {
          const username = normalizeLogin(member.username);
          if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username) || taken.has(username)) {
            throw new Error("成员用户名无效或已存在。");
          }
          taken.add(username);
          const timestamp = new Date().toISOString();
          created.push({
            id: `user-${randomUUID()}`,
            username,
            status: "active",
            passwordHash: await passwordRecord(member.password),
            createdAt: timestamp,
            updatedAt: timestamp,
          });
        }
        await writeUsers(path, [...users, ...created]);
        return created.map(publicUser);
      });
    },
    async setPassword(name, password) {
      return serial(async () => {
        const users = await readUsers(path);
        const user = users.find(item => item.status === "active" && loginName(item) === normalizeLogin(name));
        if (!user) throw Object.assign(new Error("账号不可用。"), { status: 400 });
        user.passwordHash = await passwordRecord(password);
        user.updatedAt = new Date().toISOString();
        await writeUsers(path, users);
      });
    },
    async signInVerified(email) {
      return serial(async () => {
        const normalized = validateEmail(email);
        const users = await readUsers(path);
        const existing = users.find(user => user.email === normalized);
        if (existing?.status === "active") return publicUser(existing);
        if (existing && existing.status !== "pending") {
          throw Object.assign(new Error("账号不可用。"), { status: 403 });
        }
        // A pending password might have been chosen by someone else.
        const timestamp = new Date().toISOString();
        const user = {
          id: existing?.id || `user-${randomUUID()}`, email: normalized, status: "active",
          createdAt: existing?.createdAt || timestamp, updatedAt: timestamp, verifiedAt: timestamp,
        };
        if (existing) users[users.indexOf(existing)] = user;
        else users.push(user);
        await writeUsers(path, users);
        return publicUser(user);
      });
    },
    async createPending({ email, password } = {}) {
      return serial(async () => {
        const normalized = validateEmail(email);
        const users = await readUsers(path);
        if (users.some((user) => user.email === normalized && user.status !== "pending")) throw Object.assign(new Error("该邮箱已经注册。"), { code: "EMAIL_EXISTS", status: 409 });
        const passwordHash = await passwordRecord(password);
        const existing = users.findIndex((user) => user.email === normalized);
        const timestamp = new Date().toISOString();
        const user = {
          id: existing >= 0 ? users[existing].id : `user-${randomUUID()}`,
          email: normalized,
          passwordHash,
          status: "pending",
          createdAt: existing >= 0 ? users[existing].createdAt : timestamp,
          updatedAt: timestamp,
          verifiedAt: null,
        };
        if (existing >= 0) users[existing] = user;
        else users.push(user);
        await writeUsers(path, users);
        return publicUser(user);
      });
    },
    async activate(email) {
      return serial(async () => {
        const normalized = validateEmail(email);
        const users = await readUsers(path);
        const index = users.findIndex((user) => user.email === normalized);
        if (index === -1 || users[index].status !== "pending") return null;
        const timestamp = new Date().toISOString();
        users[index] = { ...users[index], status: "active", verifiedAt: timestamp, updatedAt: timestamp };
        await writeUsers(path, users);
        return publicUser(users[index]);
      });
    },
    async verifyCredentials(name, password) {
      const normalized = normalizeLogin(name);
      const users = await readUsers(path);
      const user = users.find((item) => loginName(item) === normalized && item.status === "active");
      if (!user || !await passwordMatches(password, user.passwordHash)) return null;
      return publicUser(user);
    },
    async getByEmail(email) {
      const users = await readUsers(path);
      return publicUser(users.find((item) => item.email === normalizeLogin(email)) || null);
    },
  };
}

export { normalizeLogin as normalizeEmail, passwordMatches, passwordRecord, USERS_FILE };
