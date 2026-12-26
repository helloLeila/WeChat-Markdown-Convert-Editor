import { ownerPassword } from '../apps/wechat-editor/src/server/auth/owner-password.mjs';
import { defaultDirectory } from '../apps/wechat-editor/src/server/config-store.mjs';

const username = process.env.EDITOR_AUTH_USER?.trim();
if (!process.stdout.isTTY || !username) throw new Error('请从服务器交互终端为固定账号生成恢复码。');
console.log('一次性恢复码（10 分钟有效）', await ownerPassword(defaultDirectory(), username).issue());
