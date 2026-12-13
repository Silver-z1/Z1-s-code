import {
  hashVerifier,
  verifyVerifier,
  randomToken,
  hashSessionToken,
  fakeSalt,
  sha256Hex,
  constantTimeEqual,
  AUTH_ITERATIONS
} from './auth.js';
import { one, many, run, newId, nowIso, getMeta, setMeta } from './db.js';

export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}

export const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
export const ROOM_ID_RE = /^[1-9][0-9]{0,11}$/;
const VERIFIER_RE = /^[0-9a-f]{64}$/;
const SALT_RE = /^[0-9a-f]{16,64}$/;

/* ------------------------------------------------------------------ */
/* 输入校验                                                            */
/* ------------------------------------------------------------------ */

export function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function assertUsername(username) {
  if (!USERNAME_RE.test(username)) {
    throw new AppError('用户名需 3–20 位，只能包含字母、数字、下划线。');
  }
}

function assertDisplayName(name) {
  if (name.length < 1 || name.length > 20) throw new AppError('昵称需 1–20 个字符。');
  if (/[\u0000-\u001f<>]/.test(name)) throw new AppError('昵称含有不允许的字符。');
}

function assertRoomId(roomId) {
  if (!ROOM_ID_RE.test(roomId)) throw new AppError('直播间号需为 1–12 位数字，且不能以 0 开头。');
}

function assertAmount(amount, max = 999) {
  if (!Number.isInteger(amount) || amount < 1 || amount > max) {
    throw new AppError(`次数需为 1–${max} 的整数。`);
  }
}

export const DEFAULT_SETTINGS = Object.freeze({
  serviceRemoveSeconds: 30,
  grantFreezeSeconds: 30
});
export const MAX_SETTING_SECONDS = 86400;

function normalizeSeconds(value, fallback) {
  if (value === '' || value === null || value === undefined) return fallback;
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > MAX_SETTING_SECONDS) {
    throw new AppError(`时长需为 0–${MAX_SETTING_SECONDS} 秒的整数。`);
  }
  return seconds;
}

export async function getSettings(db) {
  const [remove, freeze] = await Promise.all([
    getMeta(db, 'service_remove_seconds', String(DEFAULT_SETTINGS.serviceRemoveSeconds)),
    getMeta(db, 'grant_freeze_seconds', String(DEFAULT_SETTINGS.grantFreezeSeconds))
  ]);
  return {
    serviceRemoveSeconds: normalizeSeconds(remove, DEFAULT_SETTINGS.serviceRemoveSeconds),
    grantFreezeSeconds: normalizeSeconds(freeze, DEFAULT_SETTINGS.grantFreezeSeconds)
  };
}

export async function updateSettings(db, input) {
  const current = await getSettings(db);
  const serviceRemoveSeconds = normalizeSeconds(input.serviceRemoveSeconds, current.serviceRemoveSeconds);
  const grantFreezeSeconds = normalizeSeconds(input.grantFreezeSeconds, current.grantFreezeSeconds);
  await setMeta(db, 'service_remove_seconds', serviceRemoveSeconds);
  await setMeta(db, 'grant_freeze_seconds', grantFreezeSeconds);
  return { serviceRemoveSeconds, grantFreezeSeconds };
}

/**
 * 每次页面请求前跑一遍：
 * 1. 下架超过设定时长的服务软删除；
 * 2. 冻结到期（且没被收回）的发放正式入账。
 *
 * 释放入账由 SQLite 触发器完成，所以并发时只有把 status 从 pending
 * 改成 released 的那一次会真正加次数。
 */
export async function sweepAutomation(db, now = nowIso()) {
  const settings = await getSettings(db);
  const cutoff = new Date(Date.parse(now) - settings.serviceRemoveSeconds * 1000).toISOString();
  const expired = await many(
    db,
    `SELECT * FROM services
     WHERE deleted_at IS NULL AND active = 0 AND offline_at IS NOT NULL AND offline_at <= ?`,
    cutoff
  );
  for (const service of expired) {
    await deleteServiceCascade(db, service, now);
  }
  await run(
    db,
    `UPDATE pending_grants SET status = 'released', decided_at = ?
     WHERE status = 'pending' AND release_at <= ?`,
    now,
    now
  );
  return settings;
}

function assertVerifier(verifier, salt) {
  if (!VERIFIER_RE.test(verifier)) throw new AppError('密码材料无效，请刷新页面后重试。');
  if (!SALT_RE.test(salt)) throw new AppError('密码盐无效，请刷新页面后重试。');
}

const SECURITY_QUESTION_MIN = 2;
const SECURITY_QUESTION_MAX = 80;
const SECURITY_ANSWER_MAX = 100;

function normalizeAnswer(value) {
  return clean(value, SECURITY_ANSWER_MAX).toLowerCase().replace(/\s+/g, ' ');
}

function assertSecurityQuestion(question) {
  if (question.length < SECURITY_QUESTION_MIN || question.length > SECURITY_QUESTION_MAX) {
    throw new AppError(`安全问题需 ${SECURITY_QUESTION_MIN}–${SECURITY_QUESTION_MAX} 个字符。`);
  }
  if (/[\u0000-\u001f<>]/.test(question)) throw new AppError('安全问题含有不允许的字符。');
}

function assertSecurityAnswer(answer) {
  if (!answer) throw new AppError('请填写安全问题的答案。');
}

/**
 * 安全问题答案的哈希。用账号已有的 salt 做区分，答案本身不落库。
 * 注意：重置密码时不能更换账号 salt，否则这里的历史哈希会全部失效。
 */
function hashSecurityAnswer(account, answer, pepper) {
  return sha256Hex(`answer:${pepper}:${account.salt}:${normalizeAnswer(answer)}`);
}

async function verifySecurityAnswer(account, answer, pepper) {
  if (!account.security_answer_hash) return false;
  const actual = await hashSecurityAnswer(account, answer, pepper);
  return constantTimeEqual(actual, account.security_answer_hash);
}

/** 第一步：只验证当前答案，不修改任何数据。 */
export async function verifyCurrentSecurity(db, accountId, answer, pepper) {
  const row = await accountById(db, accountId);
  if (!row || !row.security_answer_hash) return false;
  const value = clean(answer, SECURITY_ANSWER_MAX);
  if (!value) return false;
  return verifySecurityAnswer(row, value, pepper);
}

/** 第二步：已经由第一步确认过身份，直接写入新的问题和答案。 */
export async function setSecurity(db, account, input, pepper) {
  const row = await accountById(db, account.id);
  if (!row) throw new AppError('账号不存在。', 404);

  const question = clean(input.question, SECURITY_QUESTION_MAX);
  const answer = clean(input.answer, SECURITY_ANSWER_MAX);
  const answer2 = clean(input.answer2, SECURITY_ANSWER_MAX);

  assertSecurityQuestion(question);
  assertSecurityAnswer(answer);
  if (answer2 && answer !== answer2) throw new AppError('两次输入的安全问题答案不一致。');

  const hash = await hashSecurityAnswer(row, answer, pepper);
  await run(
    db,
    'UPDATE accounts SET security_question = ?, security_answer_hash = ? WHERE id = ?',
    question,
    hash,
    row.id
  );
  return publicAccount(await accountById(db, row.id));
}

/* ------------------------------------------------------------------ */
/* 账号                                                                */
/* ------------------------------------------------------------------ */

export function publicAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    role: row.role,
    username: row.username,
    displayName: row.display_name,
    uid: row.uid,
    salt: row.salt,
    roomId: row.room_id,
    roomName: row.room_name,
    intro: row.intro || '',
    securityQuestion: row.security_question || '',
    streamerNote: row.streamer_note || '',
    createdAt: row.created_at
  };
}

export async function accountById(db, id) {
  return one(db, 'SELECT * FROM accounts WHERE id = ?', id);
}

export async function accountByIdentifier(db, identifier) {
  const value = clean(identifier, 40);
  if (!value) return null;
  return one(
    db,
    'SELECT * FROM accounts WHERE lower(username) = lower(?) LIMIT 1',
    value
  );
}

export async function hasStreamer(db) {
  const row = await one(db, "SELECT COUNT(*) AS n FROM accounts WHERE role = 'streamer'");
  return Number(row?.n || 0) > 0;
}

export async function soleStreamer(db) {
  const row = await one(
    db,
    "SELECT * FROM accounts WHERE role = 'streamer' ORDER BY created_at ASC LIMIT 1"
  );
  return row ? publicAccount(row) : null;
}

export async function saltFor(db, identifier, pepper) {
  const account = await accountByIdentifier(db, identifier);
  return {
    salt: account ? account.salt : await fakeSalt(identifier, pepper),
    iterations: AUTH_ITERATIONS
  };
}

/** 4 位数字用户编号；避开已有编号。 */
async function allocateUid(db) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const bytes = new Uint8Array(2);
    crypto.getRandomValues(bytes);
    const uid = 1000 + ((bytes[0] * 256 + bytes[1]) % 9000);
    const exists = await one(db, 'SELECT id FROM accounts WHERE uid = ?', uid);
    if (!exists) return uid;
  }
  throw new AppError('用户编号分配失败，请稍后重试。', 503);
}

export async function register(db, input, pepper) {
  const role = input.role === 'streamer' ? 'streamer' : input.role === 'user' ? 'user' : null;
  if (!role) throw new AppError('请选择注册身份。');
  const username = clean(input.username, 20).toLowerCase();
  const displayName = clean(input.displayName, 20);
  const verifier = clean(input.verifier, 64);
  const salt = clean(input.salt, 64);
  const securityQuestion = clean(input.securityQuestion, SECURITY_QUESTION_MAX);
  const securityAnswer = clean(input.securityAnswer, SECURITY_ANSWER_MAX);

  assertUsername(username);
  assertDisplayName(displayName);
  assertVerifier(verifier, salt);
  assertSecurityQuestion(securityQuestion);
  assertSecurityAnswer(securityAnswer);

  const existing = await one(db, 'SELECT id FROM accounts WHERE lower(username) = lower(?)', username);
  if (existing) throw new AppError('这个用户名已经被占用了。', 409);

  let uid = null;
  let roomId = null;
  let roomName = null;
  let intro = '';

  if (role === 'user') {
    uid = await allocateUid(db);
  } else {
    if (await hasStreamer(db)) {
      throw new AppError('本站只允许一位主播，主播账号已经存在，不能再注册。', 409);
    }
    roomId = clean(input.roomId, 12);
    assertRoomId(roomId);
    roomName = clean(input.roomName, 24) || displayName;
    intro = clean(input.intro, 200);
    const occupied = await one(db, 'SELECT id FROM accounts WHERE room_id = ?', roomId);
    if (occupied) throw new AppError('这个直播间号已经绑定过主播账号了。', 409);
  }

  const securityAnswerHash = await hashSecurityAnswer({ salt }, securityAnswer, pepper);
  const id = newId(role === 'streamer' ? 'st' : 'us');
  const passwordHash = await hashVerifier(verifier, pepper);

  await run(
    db,
    `INSERT INTO accounts
      (id, role, username, display_name, uid, password_hash, salt, room_id, room_name, intro,
       security_question, security_answer_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    role,
    username,
    displayName,
    uid,
    passwordHash,
    salt,
    roomId,
    roomName,
    intro,
    securityQuestion,
    securityAnswerHash,
    nowIso()
  );

  return publicAccount(await accountById(db, id));
}

/**
 * 正式版首次启动时创建预置主播。
 * 默认密码 default 的 verifier 在构建时用固定 salt 预计算，Worker 里只做一次 SHA-256，
 * 不把 PBKDF2 放进每次请求的 CPU 预算。
 */
const DEFAULT_STREAMER_SALT = '0123456789abcdef0123456789abcdef';
const DEFAULT_STREAMER_VERIFIER =
  '8401de1362780594efc019e4c7cca29d72dd67891b626b64262781a4f37bbc00';

export async function bootstrapDefaultStreamer(db, { roomId, pepper }) {
  if (await hasStreamer(db)) return false;
  await register(
    db,
    {
      role: 'streamer',
      username: roomId,
      displayName: '主播',
      roomId,
      roomName: '我的直播间',
      intro: '',
      verifier: DEFAULT_STREAMER_VERIFIER,
      salt: DEFAULT_STREAMER_SALT,
      securityQuestion: '默认问题',
      securityAnswer: 'default'
    },
    pepper
  );
  return true;
}

export async function authenticate(db, identifier, verifier, pepper) {
  const account = await accountByIdentifier(db, identifier);
  if (!account) return null;
  const ok = await verifyVerifier(verifier, account.password_hash, pepper);
  return ok ? publicAccount(account) : null;
}

/* ------------------------------------------------------------------ */
/* 安全问题与密码找回                                                  */
/* ------------------------------------------------------------------ */

export async function updateSecurity(db, account, input, pepper) {
  const row = await accountById(db, account.id);
  if (!row) throw new AppError('账号不存在。', 404);

  const question = clean(input.question, SECURITY_QUESTION_MAX);
  const answer = clean(input.answer, SECURITY_ANSWER_MAX);
  const answer2 = clean(input.answer2, SECURITY_ANSWER_MAX);

  assertSecurityQuestion(question);
  assertSecurityAnswer(answer);
  if (answer2 && answer !== answer2) throw new AppError('两次输入的安全问题答案不一致。');

  if (row.security_answer_hash) {
    const currentAnswer = clean(input.currentAnswer, SECURITY_ANSWER_MAX);
    if (!currentAnswer) throw new AppError('请先填写当前安全问题的答案。');
    if (!(await verifySecurityAnswer(row, currentAnswer, pepper))) {
      throw new AppError('当前安全问题的答案不正确。', 401);
    }
  }

  const hash = await hashSecurityAnswer(row, answer, pepper);
  await run(
    db,
    'UPDATE accounts SET security_question = ?, security_answer_hash = ? WHERE id = ?',
    question,
    hash,
    row.id
  );
  return publicAccount(await accountById(db, row.id));
}

export const DELETE_CONFIRM_TEXT = '我要注销账号。';

/** 观众修改自己的用户名。 */
export async function updateUsername(db, account, input) {
  const username = clean(input.username, 20).toLowerCase();
  assertUsername(username);
  if (username === account.username) return publicAccount(await accountById(db, account.id));
  const existing = await one(db, 'SELECT id FROM accounts WHERE lower(username) = lower(?)', username);
  if (existing && existing.id !== account.id) {
    throw new AppError('这个用户名已经被占用了。', 409);
  }
  await run(
    db,
    'UPDATE accounts SET username = ? WHERE id = ?',
    username,
    account.id
  );
  return publicAccount(await accountById(db, account.id));
}

/** 观众注销：需要用户名 + 精确的确认句，连同全部业务数据一起删除。 */
export async function deleteUserAccount(db, account, input) {
  if (account.role !== 'user') throw new AppError('只有观众账号可以在这里注销。', 403);
  if (clean(input.username, 20).toLowerCase() !== account.username) {
    throw new AppError('用户名不正确。');
  }
  if (clean(input.confirmText, 40) !== DELETE_CONFIRM_TEXT) {
    throw new AppError(`请准确输入：${DELETE_CONFIRM_TEXT}`);
  }
  const statements = [
    db.prepare('DELETE FROM sessions WHERE account_id = ?').bind(account.id),
    db.prepare('DELETE FROM requests WHERE user_id = ?').bind(account.id),
    db.prepare('DELETE FROM pending_grants WHERE user_id = ?').bind(account.id),
    db.prepare('DELETE FROM notifications WHERE user_id = ?').bind(account.id),
    db.prepare('DELETE FROM ledger WHERE user_id = ?').bind(account.id),
    db.prepare('DELETE FROM cards WHERE user_id = ?').bind(account.id),
    db.prepare('DELETE FROM accounts WHERE id = ? AND role = \'user\'').bind(account.id)
  ];
  await db.batch(statements);
}

/** 主播后台的观众列表：含可用次数、冻结发放和备注。 */
export async function viewersForStreamer(db, streamerId) {
  const rows = await many(
    db,
    `SELECT a.*,
       COALESCE((SELECT SUM(c.remaining - c.held) FROM cards c
                 WHERE c.user_id = a.id AND c.streamer_id = ?), 0) AS available,
       COALESCE((SELECT SUM(c.held) FROM cards c
                 WHERE c.user_id = a.id AND c.streamer_id = ?), 0) AS held,
       (SELECT COUNT(*) FROM cards c WHERE c.user_id = a.id AND c.streamer_id = ?) AS service_count,
       COALESCE((SELECT SUM(g.amount) FROM pending_grants g
                 WHERE g.user_id = a.id AND g.streamer_id = ? AND g.status = 'pending'), 0) AS frozen,
       (SELECT MAX(r.created_at) FROM requests r
         WHERE r.user_id = a.id AND r.streamer_id = ?) AS last_request_at
     FROM accounts a
     WHERE a.role = 'user'
     ORDER BY last_request_at DESC, a.created_at ASC`,
    streamerId,
    streamerId,
    streamerId,
    streamerId,
    streamerId
  );
  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    uid: row.uid,
    note: row.streamer_note || '',
    available: Number(row.available || 0),
    held: Number(row.held || 0),
    frozen: Number(row.frozen || 0),
    serviceCount: Number(row.service_count || 0),
    lastRequestAt: row.last_request_at || null,
    createdAt: row.created_at
  }));
}

/** 主播给观众写备注。 */
export async function updateViewerNote(db, streamerId, userId, note) {
  const viewer = await one(db, "SELECT * FROM accounts WHERE id = ? AND role = 'user'", userId);
  if (!viewer) throw new AppError('没有找到这位观众。', 404);
  const value = clean(note, 60);
  await run(
    db,
    'UPDATE accounts SET streamer_note = ? WHERE id = ? AND role = \'user\'',
    value,
    userId
  );
  return { ...publicAccount(viewer), streamerNote: value };
}

/** 找回密码第一步：按角色和用户名查出安全问题。 */
export async function forgotQuestion(db, input) {
  const role = input.role === 'streamer' ? 'streamer' : 'user';
  if (role === 'streamer') {
    return soleStreamer(db);
  }
  const identifier = clean(input.identifier, 40);
  if (!identifier) return null;
  const row = await one(
    db,
    "SELECT * FROM accounts WHERE role = 'user' AND lower(username) = lower(?) LIMIT 1",
    identifier
  );
  return row ? publicAccount(row) : null;
}

/**
 * 找回密码：观众按用户名，主播按唯一账号；用安全问题答案换一次重设机会。
 * 成功后删除该账号的全部会话；salt 保持不变，安全问题哈希才有效。
 */
export async function resetPasswordWithAnswer(db, input, pepper) {
  const role = input.role === 'streamer' ? 'streamer' : 'user';
  let account;
  if (role === 'streamer') {
    account = await one(
      db,
      "SELECT * FROM accounts WHERE role = 'streamer' ORDER BY created_at ASC LIMIT 1"
    );
  } else {
    const identifier = clean(input.identifier, 40);
    if (!identifier) throw new AppError('请先填写用户名。');
    account = await one(
      db,
      "SELECT * FROM accounts WHERE role = 'user' AND lower(username) = lower(?) LIMIT 1",
      identifier
    );
  }
  if (!account) throw new AppError('没有找到这个账号。', 404);
  if (!account.security_answer_hash) {
    throw new AppError('这个账号还没有设置安全问题，无法自助找回密码。', 409);
  }

  const answer = clean(input.answer, SECURITY_ANSWER_MAX);
  if (!answer) throw new AppError('请填写安全问题的答案。');
  if (!(await verifySecurityAnswer(account, answer, pepper))) {
    throw new AppError('安全问题的答案不正确。', 401);
  }

  const verifier = clean(input.verifier, 64);
  if (!VERIFIER_RE.test(verifier)) throw new AppError('密码材料无效，请刷新页面后重试。');

  const passwordHash = await hashVerifier(verifier, pepper);
  await run(db, 'UPDATE accounts SET password_hash = ? WHERE id = ?', passwordHash, account.id);
  await run(db, 'DELETE FROM sessions WHERE account_id = ?', account.id);
  return publicAccount(account);
}

/* ------------------------------------------------------------------ */
/* 会话                                                                */
/* ------------------------------------------------------------------ */

const SESSION_DAYS = 7;

export async function createSession(db, accountId) {
  const token = randomToken(32);
  const csrf = randomToken(18);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400000);
  await run(
    db,
    'INSERT INTO sessions (id, account_id, csrf, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    await hashSessionToken(token),
    accountId,
    csrf,
    now.toISOString(),
    expires.toISOString()
  );
  return { token, csrf, expiresAt: expires.toISOString() };
}

export async function sessionAccount(db, token) {
  if (!token) return null;
  const row = await one(
    db,
    `SELECT s.csrf, s.expires_at, a.*
     FROM sessions s JOIN accounts a ON a.id = s.account_id
     WHERE s.id = ? LIMIT 1`,
    await hashSessionToken(token)
  );
  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now()) {
    await run(db, 'DELETE FROM sessions WHERE id = ?', await hashSessionToken(token));
    return null;
  }
  return { account: publicAccount(row), csrf: row.csrf };
}

export async function destroySession(db, token) {
  if (!token) return;
  await run(db, 'DELETE FROM sessions WHERE id = ?', await hashSessionToken(token));
}

/* ------------------------------------------------------------------ */
/* 主播资料 / 服务                                                     */
/* ------------------------------------------------------------------ */

export async function updateStreamerProfile(db, streamerId, input) {
  const roomName = clean(input.roomName, 24);
  const intro = clean(input.intro, 200);
  if (!roomName) throw new AppError('直播间名称不能为空。');
  await run(
    db,
    'UPDATE accounts SET room_name = ?, intro = ? WHERE id = ? AND role = \'streamer\'',
    roomName,
    intro,
    streamerId
  );
  return publicAccount(await accountById(db, streamerId));
}

export async function createService(db, streamerId, input) {
  const name = clean(input.name, 40);
  const description = clean(input.description, 500);
  const priceNote = clean(input.priceNote, 60);
  if (!name) throw new AppError('服务名称不能为空。');
  const id = newId('sv');
  const now = nowIso();
  await run(
    db,
    `INSERT INTO services (id, streamer_id, name, description, price_note, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    id,
    streamerId,
    name,
    description,
    priceNote,
    now,
    now
  );
  return mapService(await one(db, 'SELECT * FROM services WHERE id = ?', id));
}

export async function updateService(db, streamerId, serviceId, input) {
  const service = await one(
    db,
    'SELECT * FROM services WHERE id = ? AND streamer_id = ? AND deleted_at IS NULL',
    serviceId,
    streamerId
  );
  if (!service) throw new AppError('服务不存在、已移除，或不属于你的直播间。', 404);
  const name = clean(input.name, 40);
  if (!name) throw new AppError('服务名称不能为空。');
  await run(
    db,
    `UPDATE services SET name = ?, description = ?, price_note = ?, updated_at = ?
     WHERE id = ? AND streamer_id = ?`,
    name,
    clean(input.description, 500),
    clean(input.priceNote, 60),
    nowIso(),
    serviceId,
    streamerId
  );
  return mapService(await one(db, 'SELECT * FROM services WHERE id = ?', serviceId));
}

export async function setServiceActive(db, streamerId, serviceId, active) {
  const service = await one(
    db,
    'SELECT * FROM services WHERE id = ? AND streamer_id = ? AND deleted_at IS NULL',
    serviceId,
    streamerId
  );
  if (!service) throw new AppError('服务不存在、已移除，或不属于你的直播间。', 404);
  const now = nowIso();
  await run(
    db,
    `UPDATE services
     SET active = ?,
         offline_at = CASE
           WHEN ? = 1 THEN NULL
           ELSE COALESCE(offline_at, ?)
         END,
         updated_at = ?
     WHERE id = ? AND streamer_id = ?`,
    active ? 1 : 0,
    active ? 1 : 0,
    now,
    now,
    serviceId,
    streamerId
  );
  return active;
}

export async function getStreamerService(db, streamerId, serviceId) {
  return mapService(
    await one(
      db,
      `SELECT s.*,
         (SELECT COUNT(DISTINCT c.user_id) FROM cards c WHERE c.service_id = s.id) AS user_count,
         COALESCE((SELECT SUM(c.granted) FROM cards c WHERE c.service_id = s.id), 0) AS granted_total,
         COALESCE((SELECT SUM(c.remaining - c.held) FROM cards c WHERE c.service_id = s.id), 0) AS available_total,
         COALESCE((SELECT SUM(c.held) FROM cards c WHERE c.service_id = s.id), 0) AS held_total
       FROM services s
       WHERE s.id = ? AND s.streamer_id = ? AND s.deleted_at IS NULL`,
      serviceId,
      streamerId
    )
  );
}

/**
 * 移除服务时把观众侧的“剩余次数”一起清掉：
 * 1. 先取消该服务下所有待审核申请，触发器会把冻结的 held 退回去；
 * 2. 把还没到期的发放冻结直接收回，避免服务消失后又被发放；
 * 3. 给仍有剩余次数的观众留一条通知；
 * 4. 删除这些次数卡，最后软删除服务（审核历史和流水保留）。
 */
async function deleteServiceCascade(db, service, now = nowIso()) {
  await run(
    db,
    `UPDATE requests
     SET status = 'canceled', decided_at = ?, streamer_note = ?
     WHERE service_id = ? AND status = 'pending'`,
    now,
    '服务已移除，申请自动取消。',
    service.id
  );

  await run(
    db,
    `UPDATE pending_grants
     SET status = 'reclaimed', decided_at = ?
     WHERE service_id = ? AND status = 'pending'`,
    now,
    service.id
  );

  const cards = await many(db, 'SELECT * FROM cards WHERE service_id = ?', service.id);
  for (const card of cards) {
    if (card.remaining > 0) {
      await run(
        db,
        `INSERT INTO notifications
          (id, user_id, type, service_id, service_name, remaining, created_at, read_at)
         VALUES (?, ?, 'service_removed', ?, ?, ?, ?, NULL)`,
        newId('nt'),
        card.user_id,
        service.id,
        service.name,
        card.remaining,
        now
      );
    }
  }
  await run(db, 'DELETE FROM cards WHERE service_id = ?', service.id);
  await run(
    db,
    `UPDATE services
     SET deleted_at = ?, active = 0, offline_at = COALESCE(offline_at, ?), updated_at = ?
     WHERE id = ? AND deleted_at IS NULL`,
    now,
    now,
    now,
    service.id
  );
}

/** 二次确认后立即移除。 */
export async function removeServiceNow(db, streamerId, serviceId) {
  const service = await one(
    db,
    'SELECT * FROM services WHERE id = ? AND streamer_id = ? AND deleted_at IS NULL',
    serviceId,
    streamerId
  );
  if (!service) throw new AppError('服务不存在或已经被移除。', 404);
  await deleteServiceCascade(db, service, nowIso());
}

export async function unreadNotifications(db, userId) {
  return many(
    db,
    `SELECT * FROM notifications
     WHERE user_id = ? AND read_at IS NULL
     ORDER BY created_at ASC
     LIMIT 6`,
    userId
  );
}

export async function markNotificationsRead(db, ids) {
  if (!ids.length) return;
  const placeholders = ids.map(() => '?').join(', ');
  await run(
    db,
    `UPDATE notifications SET read_at = ? WHERE id IN (${placeholders}) AND read_at IS NULL`,
    nowIso(),
    ...ids
  );
}

/* ------------------------------------------------------------------ */
/* 次数卡 / 发放                                                       */
/* ------------------------------------------------------------------ */

async function grantTarget(db, targetValue) {
  const value = clean(targetValue, 40);
  if (!value) throw new AppError('请输入对方的用户编号或用户名。');
  const target = await one(
    db,
    `SELECT * FROM accounts
     WHERE role = 'user' AND (uid = ? OR lower(username) = lower(?))
     LIMIT 1`,
    /^\d+$/.test(value) ? Number(value) : -1,
    value
  );
  if (!target) throw new AppError('没有找到这位观众。请确认用户编号或用户名，观众需要先注册。', 404);
  return target;
}

async function grantService(db, streamerId, serviceId) {
  const service = await one(
    db,
    'SELECT * FROM services WHERE id = ? AND streamer_id = ? AND deleted_at IS NULL',
    clean(serviceId, 40),
    streamerId
  );
  if (!service) throw new AppError('请选择你自己直播间里仍然存在的服务。', 404);
  return service;
}

/**
 * 新发放先进入冻结期。冻结期内不写 cards，也不写 ledger；
 * 到期由 sweepAutomation 释放，或主播提前确认发放。
 */
export async function createGrant(db, streamer, input, settings = DEFAULT_SETTINGS) {
  const service = await grantService(db, streamer.id, input.serviceId);
  const target = await grantTarget(db, input.target);
  const amount = Number(input.amount);
  assertAmount(amount);
  const note = clean(input.note, 120);
  const now = nowIso();
  const seconds = normalizeSeconds(settings.grantFreezeSeconds, DEFAULT_SETTINGS.grantFreezeSeconds);
  const releaseAt = new Date(Date.parse(now) + seconds * 1000).toISOString();
  const id = newId('pg');

  await run(
    db,
    `INSERT INTO pending_grants
      (id, streamer_id, user_id, service_id, amount, note, status, created_at, release_at, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL)`,
    id,
    streamer.id,
    target.id,
    service.id,
    amount,
    note,
    now,
    releaseAt
  );

  if (seconds === 0) {
    await releaseGrant(db, streamer.id, id);
  }

  return {
    id,
    amount,
    frozen: seconds > 0,
    releaseAt,
    serviceName: service.name,
    targetName: target.display_name,
    targetUid: target.uid
  };
}

export async function releaseGrant(db, streamerId, grantId) {
  const grant = await one(
    db,
    'SELECT * FROM pending_grants WHERE id = ? AND streamer_id = ?',
    grantId,
    streamerId
  );
  if (!grant) throw new AppError('没有找到这条发放记录。', 404);
  if (grant.status !== 'pending') throw new AppError('这条发放已经处理过了。', 409);
  const now = nowIso();
  const result = await run(
    db,
    `UPDATE pending_grants SET status = 'released', decided_at = ?
     WHERE id = ? AND streamer_id = ? AND status = 'pending'`,
    now,
    grantId,
    streamerId
  );
  if (!result.meta.changes) throw new AppError('这条发放已经处理过了。', 409);
  return decorateCard(
    await one(
      db,
      `SELECT c.*, s.name AS service_name, s.price_note, s.active, s.deleted_at,
              a.display_name AS streamer_name, a.username AS streamer_username, a.room_id
       FROM cards c
       JOIN services s ON s.id = c.service_id
       JOIN accounts a ON a.id = c.streamer_id
       WHERE c.service_id = ? AND c.user_id = ?`,
      grant.service_id,
      grant.user_id
    )
  );
}

export async function reclaimGrant(db, streamerId, grantId) {
  const grant = await one(
    db,
    'SELECT * FROM pending_grants WHERE id = ? AND streamer_id = ?',
    grantId,
    streamerId
  );
  if (!grant) throw new AppError('没有找到这条发放记录。', 404);
  if (grant.status !== 'pending') throw new AppError('这条发放已经处理过了。', 409);
  const result = await run(
    db,
    `UPDATE pending_grants SET status = 'reclaimed', decided_at = ?
     WHERE id = ? AND streamer_id = ? AND status = 'pending'`,
    nowIso(),
    grantId,
    streamerId
  );
  if (!result.meta.changes) throw new AppError('这条发放已经处理过了。', 409);
  return grant;
}

export async function grantCounts(db, streamer, input) {
  const service = await one(
    db,
    'SELECT * FROM services WHERE id = ? AND streamer_id = ? AND deleted_at IS NULL',
    clean(input.serviceId, 40),
    streamer.id
  );
  if (!service) throw new AppError('请选择你自己直播间的服务。', 404);

  const targetValue = clean(input.target, 40);
  if (!targetValue) throw new AppError('请输入对方的用户编号或用户名。');
  const target = await one(
    db,
    `SELECT * FROM accounts
     WHERE role = 'user' AND (uid = ? OR lower(username) = lower(?))
     LIMIT 1`,
    /^\d+$/.test(targetValue) ? Number(targetValue) : -1,
    targetValue
  );
  if (!target) throw new AppError('没有找到这位观众。请确认用户编号或用户名，观众需要先注册。', 404);

  const amount = Number(input.amount);
  assertAmount(amount);
  const note = clean(input.note, 120);
  const now = nowIso();

  const card = await one(
    db,
    'SELECT * FROM cards WHERE service_id = ? AND user_id = ?',
    service.id,
    target.id
  );
  const cardId = card ? card.id : newId('cd');

  const upsert = db
    .prepare(
      `INSERT INTO cards
        (id, service_id, streamer_id, user_id, granted, remaining, held, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
       ON CONFLICT(service_id, user_id) DO UPDATE SET
         granted = cards.granted + excluded.granted,
         remaining = cards.remaining + excluded.remaining,
         note = excluded.note,
         updated_at = excluded.updated_at`
    )
    .bind(cardId, service.id, streamer.id, target.id, amount, amount, note, now, now);

  const ledger = db
    .prepare(
      `INSERT INTO ledger
        (id, streamer_id, user_id, service_id, request_id, type, amount, balance_after, note, created_at)
       SELECT ?, ?, ?, ?, NULL, 'grant', ?, (SELECT remaining FROM cards WHERE service_id = ? AND user_id = ?), ?, ?
       FROM (SELECT 1)`
    )
    .bind(newId('lg'), streamer.id, target.id, service.id, amount, service.id, target.id, note, now);

  await db.batch([upsert, ledger]);

  return decorateCard(
    await one(
      db,
      `SELECT c.*, s.name AS service_name, s.price_note,
              a.display_name AS streamer_name, a.username AS streamer_username, a.room_id
       FROM cards c
       JOIN services s ON s.id = c.service_id
       JOIN accounts a ON a.id = c.streamer_id
       WHERE c.service_id = ? AND c.user_id = ?`,
      service.id,
      target.id
    )
  );
}

/* ------------------------------------------------------------------ */
/* 核销                                                                */
/* ------------------------------------------------------------------ */

function makeRequestCode() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const random = new Uint8Array(2);
  crypto.getRandomValues(random);
  const suffix = String((random[0] * 256 + random[1]) % 10000).padStart(4, '0');
  return `HX${y}${m}${d}-${suffix}`;
}

export async function createRequest(db, user, input) {
  const cardId = clean(input.cardId, 40);
  const amount = Number(input.amount);
  const note = clean(input.note, 200);
  assertAmount(amount);

  const card = await one(
    db,
    `SELECT c.*, s.name AS service_name, s.active, s.deleted_at
     FROM cards c JOIN services s ON s.id = c.service_id
     WHERE c.id = ? AND c.user_id = ?`,
    cardId,
    user.id
  );
  if (!card) throw new AppError('没有找到这张次数卡，可能已被主播调整。', 404);
  if (card.deleted_at) throw new AppError('这项服务已经被移除，不能再发起核销。');
  if (!card.active) throw new AppError('这项服务已下架，暂时不能发起核销。');
  if (amount > card.remaining - card.held) throw new AppError('可用次数不足，请减少核销次数。', 409);

  let lastError = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const id = newId('rq');
    try {
      await run(
        db,
        `INSERT INTO requests
          (id, code, card_id, service_id, streamer_id, user_id, amount, status, user_note, streamer_note, created_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, '', ?, NULL)`,
        id,
        makeRequestCode(),
        card.id,
        card.service_id,
        card.streamer_id,
        user.id,
        amount,
        note,
        nowIso()
      );
      return mapRequestUser(
        await one(
          db,
          `SELECT r.*, s.name AS service_name, a.display_name AS streamer_name
           FROM requests r
           JOIN services s ON s.id = r.service_id
           JOIN accounts a ON a.id = r.streamer_id
           WHERE r.id = ?`,
          id
        )
      );
    } catch (err) {
      lastError = err;
      const message = String(err && err.message);
      if (message.includes('UNIQUE') && message.includes('code')) continue;
      if (message.includes('INSUFFICIENT_AVAILABLE')) {
        throw new AppError('可用次数不足，请减少核销次数。', 409);
      }
      if (message.includes('CARD_MISMATCH')) {
        throw new AppError('次数卡信息不一致，请刷新页面后重试。', 409);
      }
      throw err;
    }
  }
  throw lastError || new AppError('生成核销单失败，请重试。', 500);
}

export async function cancelRequest(db, user, requestId) {
  const request = await one(
    db,
    'SELECT * FROM requests WHERE id = ? AND user_id = ?',
    requestId,
    user.id
  );
  if (!request) throw new AppError('没有找到这条核销申请。', 404);
  if (request.status !== 'pending') throw new AppError('这条申请已经处理过了。', 409);
  await run(
    db,
    'UPDATE requests SET status = \'canceled\', decided_at = ? WHERE id = ? AND status = \'pending\'',
    nowIso(),
    requestId
  );
}

export async function decideRequest(db, streamer, requestId, action, note) {
  const status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : null;
  if (!status) throw new AppError('未知的审核操作。');
  const request = await one(
    db,
    'SELECT * FROM requests WHERE id = ? AND streamer_id = ?',
    requestId,
    streamer.id
  );
  if (!request) throw new AppError('没有找到这条核销申请。', 404);
  if (request.status !== 'pending') throw new AppError('这条申请已经处理过了，不能重复审核。', 409);

  try {
    await run(
      db,
      'UPDATE requests SET status = ?, streamer_note = ?, decided_at = ? WHERE id = ? AND status = \'pending\'',
      status,
      clean(note, 200),
      nowIso(),
      requestId
    );
  } catch (err) {
    const message = String(err && err.message);
    if (message.includes('HELD_UNDERFLOW')) throw new AppError('冻结次数异常，请联系管理员。', 409);
    throw err;
  }
  return status;
}

/* ------------------------------------------------------------------ */
/* 查询 / 视图数据                                                     */
/* ------------------------------------------------------------------ */

function mapService(row) {
  if (!row) return null;
  return {
    id: row.id,
    streamerId: row.streamer_id,
    name: row.name,
    description: row.description || '',
    priceNote: row.price_note || '',
    active: Boolean(row.active),
    offlineAt: row.offline_at || null,
    deletedAt: row.deleted_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    userCount: Number(row.user_count || 0),
    grantedTotal: Number(row.granted_total || 0),
    availableTotal: Number(row.available_total || 0),
    heldTotal: Number(row.held_total || 0)
  };
}

function decorateCard(row) {
  if (!row) return null;
  return {
    id: row.id,
    serviceId: row.service_id,
    streamerId: row.streamer_id,
    userId: row.user_id,
    granted: Number(row.granted),
    remaining: Number(row.remaining),
    held: Number(row.held),
    available: Math.max(0, Number(row.remaining) - Number(row.held)),
    note: row.note || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    service: {
      id: row.service_id,
      name: row.service_name,
      active: Boolean(row.active),
      deleted: Boolean(row.deleted_at)
    },
    streamer: {
      displayName: row.streamer_name,
      accountName: row.streamer_username,
      roomId: row.room_id
    }
  };
}

function mapRequestUser(row) {
  return {
    id: row.id,
    code: row.code,
    cardId: row.card_id,
    serviceId: row.service_id,
    streamerId: row.streamer_id,
    userId: row.user_id,
    amount: Number(row.amount),
    status: row.status,
    userNote: row.user_note || '',
    streamerNote: row.streamer_note || '',
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    service: { id: row.service_id, name: row.service_name },
    streamer: { displayName: row.streamer_name }
  };
}

function mapRequestStreamer(row) {
  return {
    id: row.id,
    code: row.code,
    cardId: row.card_id,
    serviceId: row.service_id,
    streamerId: row.streamer_id,
    userId: row.user_id,
    amount: Number(row.amount),
    status: row.status,
    userNote: row.user_note || '',
    streamerNote: row.streamer_note || '',
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    service: { id: row.service_id, name: row.service_name },
    user: {
      id: row.user_id,
      username: row.user_username,
      displayName: row.user_name,
      uid: row.user_uid
    }
  };
}

export async function servicesForStreamer(db, streamerId) {
  const rows = await many(
    db,
    `SELECT s.*,
       (SELECT COUNT(DISTINCT c.user_id) FROM cards c WHERE c.service_id = s.id) AS user_count,
       COALESCE((SELECT SUM(c.granted) FROM cards c WHERE c.service_id = s.id), 0) AS granted_total,
       COALESCE((SELECT SUM(c.remaining - c.held) FROM cards c WHERE c.service_id = s.id), 0) AS available_total,
       COALESCE((SELECT SUM(c.held) FROM cards c WHERE c.service_id = s.id), 0) AS held_total
     FROM services s
     WHERE s.streamer_id = ? AND s.deleted_at IS NULL
     ORDER BY s.active DESC, s.created_at ASC`,
    streamerId
  );
  return rows.map(mapService);
}

export async function publicServices(db, streamerId) {
  const rows = await many(
    db,
    `SELECT s.*,
       (SELECT COUNT(DISTINCT c.user_id) FROM cards c WHERE c.service_id = s.id) AS user_count,
       COALESCE((SELECT SUM(c.granted) FROM cards c WHERE c.service_id = s.id), 0) AS granted_total,
       COALESCE((SELECT SUM(c.remaining - c.held) FROM cards c WHERE c.service_id = s.id), 0) AS available_total,
       COALESCE((SELECT SUM(c.held) FROM cards c WHERE c.service_id = s.id), 0) AS held_total
     FROM services s
     WHERE s.streamer_id = ? AND s.active = 1 AND s.deleted_at IS NULL
     ORDER BY s.created_at ASC`,
    streamerId
  );
  return rows.map(mapService);
}

export async function listRooms(db, keyword = '') {
  const q = clean(keyword, 40);
  const like = `%${q}%`;
  const rows = await many(
    db,
    `SELECT a.*,
       (SELECT COUNT(*) FROM services s
         WHERE s.streamer_id = a.id AND s.active = 1 AND s.deleted_at IS NULL) AS service_count,
       (SELECT COUNT(DISTINCT c.user_id) FROM cards c WHERE c.streamer_id = a.id) AS user_count,
       COALESCE((SELECT SUM(c.remaining - c.held) FROM cards c WHERE c.streamer_id = a.id), 0) AS available_total
     FROM accounts a
     WHERE a.role = 'streamer'
       AND (? = '' OR a.room_name LIKE ? OR a.room_id LIKE ? OR a.display_name LIKE ?)
     ORDER BY user_count DESC, service_count DESC, a.created_at ASC`,
    q,
    like,
    like,
    like
  );
  return rows.map((row) => ({
    ...publicAccount(row),
    displayName: row.room_name,
    serviceCount: Number(row.service_count || 0),
    userCount: Number(row.user_count || 0),
    availableTotal: Number(row.available_total || 0)
  }));
}

export async function getRoom(db, roomId) {
  const streamer = await one(db, 'SELECT * FROM accounts WHERE role = \'streamer\' AND room_id = ?', roomId);
  if (!streamer) return null;
  const services = await publicServices(db, streamer.id);
  return {
    displayName: streamer.room_name,
    streamer: publicAccount(streamer),
    services
  };
}

export async function cardsForUser(db, userId) {
  const rows = await many(
    db,
    `SELECT c.*, s.name AS service_name, s.active, s.deleted_at,
            a.display_name AS streamer_name, a.username AS streamer_username, a.room_id
     FROM cards c
     JOIN services s ON s.id = c.service_id
     JOIN accounts a ON a.id = c.streamer_id
     WHERE c.user_id = ?
     ORDER BY c.updated_at DESC`,
    userId
  );
  return rows.map(decorateCard);
}

export async function cardsForStreamer(db, streamerId) {
  const rows = await many(
    db,
    `SELECT c.*, s.name AS service_name, s.active, s.deleted_at,
            u.display_name AS user_name, u.username AS user_username, u.uid AS user_uid
     FROM cards c
     JOIN services s ON s.id = c.service_id
     JOIN accounts u ON u.id = c.user_id
     WHERE c.streamer_id = ?
     ORDER BY c.updated_at DESC
     LIMIT 60`,
    streamerId
  );
  return rows.map((row) => ({
    ...decorateCard(row),
    user: { id: row.user_id, displayName: row.user_name, username: row.user_username, uid: row.user_uid },
    service: {
      id: row.service_id,
      name: row.service_name,
      active: Boolean(row.active),
      deleted: Boolean(row.deleted_at)
    }
  }));
}

export async function grantsForStreamer(db, streamerId, limit = 20) {
  const rows = await many(
    db,
    `SELECT g.*, s.name AS service_name,
            u.display_name AS user_name, u.username AS user_username, u.uid AS user_uid
     FROM pending_grants g
     JOIN services s ON s.id = g.service_id
     JOIN accounts u ON u.id = g.user_id
     WHERE g.streamer_id = ?
     ORDER BY g.created_at DESC
     LIMIT ?`,
    streamerId,
    limit
  );
  return rows.map((row) => ({
    id: row.id,
    amount: Number(row.amount),
    note: row.note || '',
    status: row.status,
    createdAt: row.created_at,
    releaseAt: row.release_at,
    decidedAt: row.decided_at,
    serviceName: row.service_name,
    serviceId: row.service_id,
    user: {
      id: row.user_id,
      displayName: row.user_name,
      username: row.user_username,
      uid: row.user_uid
    }
  }));
}

export async function frozenTotalForUser(db, userId) {
  const row = await one(
    db,
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount
     FROM pending_grants WHERE user_id = ? AND status = 'pending'`,
    userId
  );
  return { count: Number(row.n || 0), amount: Number(row.amount || 0) };
}

export async function requestsForUser(db, userId, status = '') {
  const rows = await many(
    db,
    `SELECT r.*, s.name AS service_name, a.display_name AS streamer_name
     FROM requests r
     JOIN services s ON s.id = r.service_id
     JOIN accounts a ON a.id = r.streamer_id
     WHERE r.user_id = ? AND (? = '' OR r.status = ?)
     ORDER BY r.created_at DESC
     LIMIT 100`,
    userId,
    status,
    status
  );
  return rows.map(mapRequestUser);
}

export async function requestsForStreamer(db, streamerId, status = '') {
  const rows = await many(
    db,
    `SELECT r.*, s.name AS service_name,
            u.display_name AS user_name, u.username AS user_username, u.uid AS user_uid
     FROM requests r
     JOIN services s ON s.id = r.service_id
     JOIN accounts u ON u.id = r.user_id
     WHERE r.streamer_id = ? AND (? = '' OR r.status = ?)
     ORDER BY r.created_at DESC
     LIMIT 100`,
    streamerId,
    status,
    status
  );
  return rows.map(mapRequestStreamer);
}

export async function pendingForStreamer(db, streamerId, limit = 4) {
  const rows = await many(
    db,
    `SELECT r.*, s.name AS service_name,
            u.display_name AS user_name, u.username AS user_username, u.uid AS user_uid
     FROM requests r
     JOIN services s ON s.id = r.service_id
     JOIN accounts u ON u.id = r.user_id
     WHERE r.streamer_id = ? AND r.status = 'pending'
     ORDER BY r.created_at ASC
     LIMIT ?`,
    streamerId,
    limit
  );
  return rows.map(mapRequestStreamer);
}

export async function requestCounts(db, column, id) {
  const row = await one(
    db,
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
       SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
       SUM(CASE WHEN status = 'canceled' THEN 1 ELSE 0 END) AS canceled
     FROM requests WHERE ${column} = ?`,
    id
  );
  return {
    all: Number(row.total || 0),
    pending: Number(row.pending || 0),
    approved: Number(row.approved || 0),
    rejected: Number(row.rejected || 0),
    canceled: Number(row.canceled || 0)
  };
}

export async function ledgerForStreamer(db, streamerId, limit = 12) {
  const rows = await many(
    db,
    `SELECT l.*, s.name AS service_name, u.display_name AS user_name, u.uid AS user_uid
     FROM ledger l
     JOIN services s ON s.id = l.service_id
     JOIN accounts u ON u.id = l.user_id
     WHERE l.streamer_id = ?
     ORDER BY l.created_at DESC
     LIMIT ?`,
    streamerId,
    limit
  );
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    amount: Number(row.amount),
    balanceAfter: Number(row.balance_after),
    note: row.note || '',
    createdAt: row.created_at,
    serviceName: row.service_name,
    userName: row.user_name,
    userUid: row.user_uid,
    user_id: row.user_id,
    service_id: row.service_id,
    request_id: row.request_id
  }));
}

export async function statsForUser(db, userId) {
  const cards = await one(
    db,
    `SELECT COUNT(*) AS service_count,
            COALESCE(SUM(granted), 0) AS granted,
            COALESCE(SUM(remaining - held), 0) AS available,
            COALESCE(SUM(held), 0) AS held
     FROM cards WHERE user_id = ?`,
    userId
  );
  const redeemed = await one(
    db,
    'SELECT COALESCE(SUM(amount), 0) AS n FROM ledger WHERE user_id = ? AND type = \'redeem\'',
    userId
  );
  const pending = await one(
    db,
    'SELECT COUNT(*) AS n FROM requests WHERE user_id = ? AND status = \'pending\'',
    userId
  );
  const frozen = await frozenTotalForUser(db, userId);
  return {
    serviceCount: Number(cards.service_count || 0),
    granted: Number(cards.granted || 0),
    available: Number(cards.available || 0),
    held: Number(cards.held || 0),
    redeemed: Number(redeemed.n || 0),
    pendingCount: Number(pending.n || 0),
    frozenCount: frozen.count,
    frozenAmount: frozen.amount
  };
}

export async function statsForStreamer(db, streamerId) {
  const cards = await one(
    db,
    `SELECT COUNT(*) AS service_count,
            COUNT(DISTINCT user_id) AS user_count,
            COALESCE(SUM(granted), 0) AS granted_total,
            COALESCE(SUM(remaining - held), 0) AS available_total,
            COALESCE(SUM(held), 0) AS held_total
     FROM cards WHERE streamer_id = ?`,
    streamerId
  );
  const redeemed = await one(
    db,
    'SELECT COALESCE(SUM(amount), 0) AS n FROM ledger WHERE streamer_id = ? AND type = \'redeem\'',
    streamerId
  );
  const pending = await one(
    db,
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount
     FROM requests WHERE streamer_id = ? AND status = 'pending'`,
    streamerId
  );
  const today = await one(
    db,
    `SELECT COALESCE(SUM(amount), 0) AS n FROM ledger
     WHERE streamer_id = ? AND type = 'redeem'
       AND date(created_at, '+8 hours') = date('now', '+8 hours')`,
    streamerId
  );
  const frozen = await one(
    db,
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount
     FROM pending_grants WHERE streamer_id = ? AND status = 'pending'`,
    streamerId
  );
  return {
    serviceCount: Number(cards.service_count || 0),
    userCount: Number(cards.user_count || 0),
    grantedTotal: Number(cards.granted_total || 0),
    availableTotal: Number(cards.available_total || 0),
    heldTotal: Number(cards.held_total || 0),
    redeemedTotal: Number(redeemed.n || 0),
    pendingCount: Number(pending.n || 0),
    pendingAmount: Number(pending.amount || 0),
    frozenCount: Number(frozen.n || 0),
    frozenTotal: Number(frozen.amount || 0),
    todayRedeemed: Number(today.n || 0)
  };
}

export async function publicStats(db) {
  const row = await one(
    db,
    `SELECT
       (SELECT COUNT(*) FROM accounts WHERE role = 'streamer') AS rooms,
       (SELECT COUNT(*) FROM services WHERE active = 1 AND deleted_at IS NULL) AS services,
       (SELECT COUNT(*) FROM accounts WHERE role = 'user') AS users,
       (SELECT COALESCE(SUM(amount), 0) FROM ledger WHERE type = 'redeem') AS redeemed`
  );
  return {
    rooms: Number(row.rooms || 0),
    services: Number(row.services || 0),
    users: Number(row.users || 0),
    redeemed: Number(row.redeemed || 0)
  };
}

export { mapService, mapRequestUser, mapRequestStreamer, decorateCard };
