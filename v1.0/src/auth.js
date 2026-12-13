/**
 * 认证相关的纯函数。
 *
 * 免费版 Workers 每次请求只有 10ms CPU，所以不在服务端做 scrypt / PBKDF2：
 *   浏览器用 Web Crypto 做 PBKDF2-SHA256（100,000 次）得到 verifier；
 *   服务端只做一次 SHA-256(pepper + ':' + verifier) 后比对。
 * 这样即使数据库泄露，攻击者拿到的也是加过 pepper 的 verifier，
 * 仍然需要重新跑 PBKDF2 才能得到可登录的 verifier。
 */

export const AUTH_ITERATIONS = 100000;

const encoder = new TextEncoder();

export function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

export function randomBytes(length = 32) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function randomToken(length = 32) {
  return bytesToHex(randomBytes(length));
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)));
  return bytesToHex(new Uint8Array(digest));
}

/** 仅供本地 seed / 测试使用；生产环境由浏览器计算。 */
export async function deriveVerifier(password, salt, iterations = AUTH_ITERATIONS) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(String(password)), 'PBKDF2', false, [
    'deriveBits'
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(String(salt)), iterations },
    key,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

/** 会话 Cookie 里放原始 token，D1 里只存它的 SHA-256。 */
export function hashSessionToken(token) {
  return sha256Hex(`session:${token}`);
}

/** 服务端保存的密码材料。 */
export function hashVerifier(verifier, pepper) {
  return sha256Hex(`verifier:${pepper}:${verifier}`);
}

export async function verifyVerifier(verifier, stored, pepper) {
  const expected = await hashVerifier(verifier, pepper);
  return constantTimeEqual(expected, stored);
}

/** 未知用户也返回一个稳定的假 salt，避免通过响应差异枚举用户名。 */
export function fakeSalt(username, pepper) {
  return sha256Hex(`fake-salt:${pepper}:${String(username).toLowerCase()}`).then((hex) => hex.slice(0, 32));
}

/**
 * 改安全问题第二步的短期通行证：账号 id + 过期时间 + HMAC 签名。
 * 只存在 HttpOnly Cookie 里，不落库；过期或换账号即失效。
 */
export async function createSecurityTicket(accountId, pepper, ttlMs = 10 * 60 * 1000) {
  const expires = Date.now() + ttlMs;
  const signature = await sha256Hex(`security-ticket:${pepper}:${accountId}:${expires}`);
  return `${accountId}.${expires}.${signature}`;
}

export async function verifySecurityTicket(token, accountId, pepper) {
  if (!token) return false;
  const parts = String(token).split('.');
  if (parts.length !== 3) return false;
  const [id, expires, signature] = parts;
  if (id !== String(accountId)) return false;
  const deadline = Number(expires);
  if (!Number.isFinite(deadline) || deadline < Date.now()) return false;
  const expected = await sha256Hex(`security-ticket:${pepper}:${accountId}:${expires}`);
  return constantTimeEqual(signature, expected);
}

/** 长度相同的十六进制/字符串常量时间比较。 */
export function constantTimeEqual(a, b) {
  const left = String(a);
  const right = String(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

/** HTML 里嵌入 JSON 时避免 </script> 提前闭合。 */
export function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** 统一房间号/用户名输入。 */
export function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

export function nowIso() {
  return new Date().toISOString();
}
