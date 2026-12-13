/**
 * v1.0 正式版本地端到端测试。
 *
 * 直接启动 src/local/server.js（真实 HTTP + 本地 D1 + 静态资源），
 * 用临时数据库跑完整的观众/主播流程，结束后清理。
 *
 * 运行：node test/e2e.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deriveVerifier } from '../src/auth.js';

const root = resolve(import.meta.dirname, '..');
const dataDir = mkdtempSync(join(tmpdir(), 'bc-v1-'));
const dataFile = join(dataDir, 'db.sqlite');
const port = 19000 + Math.floor(Math.random() * 800);
const base = `http://127.0.0.1:${port}`;
const ROOM_ID = '1811332471';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

function randomSalt() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

class Client {
  cookies = new Map();

  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  store(response) {
    for (const raw of response.headers.getSetCookie?.() || []) {
      const pair = raw.split(';')[0];
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (!value || /Max-Age=0/i.test(raw)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(path, { method = 'GET', form, headers = {} } = {}) {
    const finalHeaders = { ...headers };
    if (this.cookies.size) finalHeaders.Cookie = this.cookieHeader();
    let body;
    if (form) {
      body = new URLSearchParams(form).toString();
      finalHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
      finalHeaders.Origin = base;
    }
    const response = await fetch(base + path, { method, headers: finalHeaders, body, redirect: 'manual' });
    this.store(response);
    return response;
  }

  async page(path) {
    const response = await this.request(path);
    const html = await response.text();
    return { response, html, csrf: csrfOf(html) };
  }

  async post(path, form) {
    return this.request(path, { method: 'POST', form });
  }
}

function csrfOf(html) {
  return html.match(/name="_csrf" value="([^"]+)"/)?.[1] || '';
}

async function register(
  client,
  {
    role = 'user',
    username,
    displayName,
    password,
    roomId,
    roomName,
    intro = '',
    securityQuestion,
    securityAnswer
  }
) {
  const { csrf } = await client.page(`/register?role=${role}`);
  const salt = randomSalt();
  const verifier = await deriveVerifier(password, salt);
  const question =
    securityQuestion === undefined
      ? role === 'streamer'
        ? '主播第一次开播的年份？'
        : '你的昵称是什么？'
      : securityQuestion;
  const answer =
    securityAnswer === undefined ? (role === 'streamer' ? '2024' : displayName) : securityAnswer;
  return client.post('/register', {
    _csrf: csrf,
    role,
    username,
    displayName,
    verifier,
    salt,
    roomId,
    roomName,
    intro,
    securityQuestion: question,
    securityAnswer: answer
  });
}

async function login(client, identifier, password) {
  const { csrf } = await client.page('/login');
  const saltResponse = await client.request(`/api/auth/salt?identifier=${encodeURIComponent(identifier)}`);
  const { salt } = await saltResponse.json();
  const verifier = await deriveVerifier(password, salt);
  return client.post('/login', { _csrf: csrf, identifier, verifier, next: '' });
}

async function resetPassword(client, { role = 'streamer', identifier = ROOM_ID, answer, newPassword }) {
  const query = `/forgot?role=${role}${identifier ? `&identifier=${encodeURIComponent(identifier)}` : ''}`;
  const { csrf } = await client.page(query);
  const saltResponse = await client.request(`/api/auth/salt?identifier=${encodeURIComponent(identifier)}`);
  const { salt } = await saltResponse.json();
  const verifier = await deriveVerifier(newPassword, salt);
  return client.post('/forgot', { _csrf: csrf, role, identifier, answer, verifier });
}

function locationOf(response) {
  return response.headers.get('location') || '';
}

const server = spawn(process.execPath, ['src/local/server.js'], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    DATA_FILE: dataFile,
    AUTH_PEPPER: 'e2e-test-pepper',
    ROOM_ID,
    SITE_NAME: 'StreamerConnect',
    SITE_HOST: 'test.example.com',
    ALLOW_VIEWER_REGISTRATION: '1'
  },
  stdio: 'ignore'
});

async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return;
    } catch {
      /* 还没起来 */
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw new Error('本地服务器启动超时');
}

function cleanup() {
  try {
    server.kill();
  } catch {
    /* ignore */
  }
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

process.on('exit', cleanup);
process.on('SIGINT', () => {
  cleanup();
  process.exit(130);
});

try {
  await waitForServer();
  console.log(`\n本地服务已启动：${base}\n`);

  /* ---------- 01 公开页面 ---------- */
  console.log('01 公开页面与静态资源');
  {
    const health = await fetch(`${base}/api/health`);
    const healthJson = await health.json();
    check('健康检查 200', health.status === 200);
    check('健康检查返回 ok', healthJson.ok === true);

    const guest = new Client();
    const home = await guest.page('/');
    check('首页 200', home.response.status === 200);
    check('首页包含站点名', home.html.includes('StreamerConnect'));
    check('首页无模板错误', !/undefined|\[object Object\]|NaN/.test(home.html));

    const css = await guest.request('/assets/styles.css');
    check('样式表 200', css.status === 200);
    check('样式表 MIME 正确', (css.headers.get('content-type') || '').includes('text/css'));
    const appJs = await guest.request('/assets/app.js');
    check('客户端脚本 200', appJs.status === 200);

    const rooms = await guest.request('/rooms');
    check('主播广场跳回首页', rooms.status === 303 && locationOf(rooms) === '/');
    const guide = await guest.page('/guide');
    check('使用说明 200', guide.response.status === 200);

    const missing = await guest.request('/nope');
    check('404 页面', missing.status === 404);
    const me = await guest.request('/me');
    check('未登录访问 /me 跳登录', me.status === 303 && locationOf(me).startsWith('/login'));
    const workbench = await guest.request('/streamer');
    check('未登录访问主播后台跳登录', workbench.status === 303 && locationOf(workbench).startsWith('/login'));
  }

  /* ---------- 02 初始账号与注册 ---------- */
  console.log('\n02 初始账号、登录与观众注册');
  const xingye = new Client();
  {
    const setup = await new Client().request('/setup');
    check('/setup 已关闭并跳登录', setup.status === 303 && locationOf(setup) === '/login');
    const page = await new Client().page('/login');
    check('登录页无演示账号', !page.html.includes('alice') && !page.html.includes('xingye'));
  }

  {
    const wrong = await login(new Client(), ROOM_ID, 'wrong-password');
    check('默认账号错误密码被拒绝', wrong.status === 303 && locationOf(wrong) === '/login');
  }

  {
    const response = await login(xingye, ROOM_ID, 'default');
    check('默认主播账号登录 303', response.status === 303, `status=${response.status}`);
    check('默认主播登录跳 /streamer', locationOf(response) === '/streamer', locationOf(response));
    const overview = await xingye.page('/streamer');
    check('主播后台 200', overview.response.status === 200);
    check('主播后台显示固定房间号', overview.html.includes(ROOM_ID));
    check('主播后台无模板错误', !/undefined|\[object Object\]/.test(overview.html));
    const settings = await xingye.page('/streamer/settings');
    check('设置页显示默认安全问题', settings.html.includes('默认问题'));
  }

  {
    const db = new DatabaseSync(dataFile);
    const streamers = db.prepare("SELECT username, room_id FROM accounts WHERE role = 'streamer'").all();
    check('首次访问只创建一个主播账号', streamers.length === 1, `count=${streamers.length}`);
    check('初始账号名等于 ROOM_ID', streamers[0]?.username === ROOM_ID);
    check('初始账号房间号等于 ROOM_ID', streamers[0]?.room_id === ROOM_ID);
    db.close();
  }

  const alice = new Client();
  {
    const response = await register(alice, { username: 'alice', displayName: '阿狸', password: 'user123' });
    check('观众注册 303', response.status === 303, `status=${response.status}`);
    check('观众注册跳 /me', locationOf(response) === '/me', locationOf(response));
    const me = await alice.page('/me');
    check('观众登录态 /me 200', me.response.status === 200);
    check('/me 显示昵称', me.html.includes('阿狸'));
    alice.uid = me.html.match(/data-copy="(\d{4})"/)?.[1] || '';
    check('/me 显示 4 位 UID', /UID \d{4}/.test(me.html), alice.uid);
    check('/me 无模板错误', !/undefined|\[object Object\]/.test(me.html));
  }

  {
    const duplicate = new Client();
    const response = await register(duplicate, { username: 'alice', displayName: '冒牌阿狸', password: 'user123' });
    check('重复用户名被拒绝', response.status === 303 && locationOf(response).startsWith('/register'));
    const page = await duplicate.page('/register');
    check('重复用户名有提示', page.html.includes('已经被占用'));
  }

  {
    const page = await new Client().page('/register');
    check('已有主播后注册页只有观众表单', !page.html.includes('我是主播'));
    check('注册页有安全问题字段', page.html.includes('name="securityQuestion"'));
  }

  /* ---------- 03 服务发布 ---------- */
  console.log('\n03 服务发布、编辑与上下架');
  let serviceId = '';
  {
    const page = await xingye.page('/streamer/services');
    const response = await xingye.post('/streamer/services', {
      _csrf: page.csrf,
      name: '王者荣耀·陪练上分',
      description: '一局一结，按你的段位和位置安排。',
      priceNote: '约 25 分钟 / 局'
    });
    check('发布服务 303', response.status === 303);
    const after = await xingye.page('/streamer/services');
    check('服务出现在管理页', after.html.includes('王者荣耀·陪练上分'));
    serviceId = after.html.match(/\/streamer\/services\/([^/]+)\/update/)?.[1] || '';
    check('能解析出 serviceId', Boolean(serviceId));
  }

  {
    const page = await xingye.page('/streamer/services');
    const response = await xingye.post(`/streamer/services/${serviceId}/update`, {
      _csrf: page.csrf,
      name: '王者荣耀·陪练上分（晚场）',
      description: '晚上八点后开打。',
      priceNote: '约 30 分钟 / 局'
    });
    check('编辑服务 303', response.status === 303);
    const after = await xingye.page('/streamer/services');
    check('编辑后的名称生效', after.html.includes('晚场'));
  }

  {
    const page = await xingye.page('/streamer/services');
    const response = await xingye.post(`/streamer/services/${serviceId}/toggle`, { _csrf: page.csrf });
    check('下架服务 303', response.status === 303);
    const room = await new Client().page('/');
    check('下架后首页仍可访问', room.response.status === 200);
    check('下架服务从首页消失', !room.html.includes('约 30 分钟 / 局'));
  }

  {
    const page = await xingye.page('/streamer/services');
    await xingye.post(`/streamer/services/${serviceId}/toggle`, { _csrf: page.csrf });
    const room = await new Client().page('/');
    check('重新上架后显示可核销', room.html.includes('可核销'));
  }

  {
    const page = await alice.page('/me');
    const response = await alice.post('/streamer/services', { _csrf: page.csrf, name: '越权服务' });
    check('观众不能发布服务（重定向）', response.status === 303 && locationOf(response) === '/me');
  }

  /* ---------- 04 发放次数 ---------- */
  console.log('\n04 主播发放次数');
  {
    // 后面几节测的是“已经到账”的核销流程，这里先把冻结时长设为 0。
    // 冻结功能本身在第 13 节单独测。
    const settingsPage = await xingye.page('/streamer/settings');
    const saved = await xingye.post('/streamer/settings/timers', {
      _csrf: settingsPage.csrf,
      serviceRemoveSeconds: '30',
      grantFreezeSeconds: '0'
    });
    check('可以设置冻结时长为 0', saved.status === 303);
  }
  {
    const page = await xingye.page('/streamer/grants');
    check('发放页 200', page.response.status === 200);
    const option = page.html.match(/<option value="([^"]+)"/)?.[1] || '';
    check('发放页有服务下拉框', Boolean(option));
    check('下拉框是刚发布的服务', option === serviceId, `${option} vs ${serviceId}`);

    const bad = await xingye.post('/streamer/grants', {
      _csrf: page.csrf,
      serviceId: option,
      target: '999999',
      amount: '1',
      note: ''
    });
    check('不存在的观众被拒绝', bad.status === 303);
    const badPage = await xingye.page('/streamer/grants');
    check('不存在观众有提示', badPage.html.includes('没有找到这位观众'));

    const fresh = await xingye.page('/streamer/grants');
    const response = await xingye.post('/streamer/grants', {
      _csrf: fresh.csrf,
      serviceId: option,
      target: alice.uid,
      amount: '5',
      note: '测试发放'
    });
    check('按 UID 发放 303', response.status === 303);
    const after = await xingye.page('/streamer/grants');
    check('发放页出现观众昵称', after.html.includes('阿狸'));
    check('流水显示发放备注', after.html.includes('测试发放'));
  }

  {
    const page = await alice.page('/me');
    check('观众 /me 显示可用 5 次', page.html.includes('5'));
    check('观众看到服务名称', page.html.includes('王者荣耀'));
    const cardId = page.html.match(/name="cardId" value="([^"]+)"/)?.[1] || '';
    check('能解析出 cardId', Boolean(cardId));
    alice.cardId = cardId;
  }

  /* ---------- 05 发起核销 ---------- */
  console.log('\n05 观众发起核销');
  let requestId = '';
  {
    const page = await alice.page('/me');
    const over = await alice.post('/me/requests', {
      _csrf: page.csrf,
      cardId: alice.cardId,
      amount: '99',
      note: '超量测试'
    });
    check('超量核销被拒绝', over.status === 303);
    const overPage = await alice.page('/me');
    check('超量提示可用次数不足', overPage.html.includes('可用次数不足'));

    const fresh = await alice.page('/me');
    const response = await alice.post('/me/requests', {
      _csrf: fresh.csrf,
      cardId: alice.cardId,
      amount: '2',
      note: '两局陪练'
    });
    check('发起核销 303', response.status === 303);
    const requests = await alice.page('/me/requests');
    check('核销记录页出现申请', requests.html.includes('两局陪练'));
    check('核销记录状态为待审核', requests.html.includes('待审核'));
    requestId = requests.html.match(/\/me\/requests\/([^/]+)\/cancel/)?.[1] || '';
    check('能解析出 requestId', Boolean(requestId));
  }

  /* ---------- 06 主播通过 ---------- */
  console.log('\n06 主播审核通过');
  {
    const reviews = await xingye.page('/streamer/reviews');
    check('待审核页 200', reviews.response.status === 200);
    check('待审核页出现申请', reviews.html.includes('两局陪练'));
    const id = reviews.html.match(/\/streamer\/reviews\/([^/]+)\/approve/)?.[1] || '';
    check('能解析出待审核单号', Boolean(id));
    const response = await xingye.post(`/streamer/reviews/${id}/approve`, {
      _csrf: reviews.csrf,
      note: '已确认'
    });
    check('通过审核 303', response.status === 303);

    const again = await xingye.page('/streamer/reviews');
    const duplicate = await xingye.post(`/streamer/reviews/${id}/approve`, {
      _csrf: again.csrf,
      note: '重复'
    });
    check('重复审核返回 303', duplicate.status === 303);
    const duplicatePage = await xingye.page('/streamer/reviews');
    check('重复审核有提示', duplicatePage.html.includes('已经处理过'));

    const mine = await alice.page('/me');
    check('通过后可用次数变为 3', mine.html.includes('3'));
    const history = await alice.page('/me/requests');
    check('核销记录显示已核销', history.html.includes('已核销'));
  }

  /* ---------- 07 取消退回 ---------- */
  console.log('\n07 观众取消核销');
  {
    const page = await alice.page('/me');
    const submitted = await alice.post('/me/requests', {
      _csrf: page.csrf,
      cardId: alice.cardId,
      amount: '1',
      note: '取消测试'
    });
    check('创建取消测试申请', submitted.status === 303);
    const list = await alice.page('/me/requests');
    const id = list.html.match(/\/me\/requests\/([^/]+)\/cancel/)?.[1] || '';
    const fresh = await alice.page('/me/requests');
    const cancel = await alice.post(`/me/requests/${id}/cancel`, { _csrf: fresh.csrf });
    check('取消核销 303', cancel.status === 303);
    const after = await alice.page('/me/requests');
    check('取消后显示已取消', after.html.includes('已取消'));
    const me = await alice.page('/me');
    check('取消后可用次数恢复 3', me.html.includes('3'));
  }

  /* ---------- 08 主播驳回 ---------- */
  console.log('\n08 主播驳回核销');
  {
    const page = await alice.page('/me');
    await alice.post('/me/requests', {
      _csrf: page.csrf,
      cardId: alice.cardId,
      amount: '1',
      note: '驳回测试'
    });
    const reviews = await xingye.page('/streamer/reviews');
    const id = reviews.html.match(/\/streamer\/reviews\/([^/]+)\/approve/)?.[1] || '';
    check('待审核页出现驳回测试', Boolean(id));
    const response = await xingye.post(`/streamer/reviews/${id}/reject`, {
      _csrf: reviews.csrf,
      note: '次数对不上'
    });
    check('驳回 303', response.status === 303);
    const history = await alice.page('/me/requests');
    check('驳回后显示已驳回', history.html.includes('已驳回'));
    const me = await alice.page('/me');
    check('驳回后可用次数仍为 3', me.html.includes('3'));
  }

  /* ---------- 09 CSRF 与权限 ---------- */
  console.log('\n09 CSRF、角色权限与退出');
  {
    const page = await alice.page('/me');
    const noCsrf = await alice.post('/me/requests', { cardId: alice.cardId, amount: '1' });
    check('缺少 CSRF 返回 403', noCsrf.status === 403, `status=${noCsrf.status}`);
    const wrong = await alice.post('/me/requests', { _csrf: 'x'.repeat(40), cardId: alice.cardId, amount: '1' });
    check('错误 CSRF 返回 403', wrong.status === 403, `status=${wrong.status}`);

    const streamerPage = await xingye.page('/streamer/services');
    const cross = await alice.post('/streamer/grants', {
      _csrf: streamerPage.csrf,
      serviceId,
      target: alice.uid,
      amount: '1'
    });
    check('观众使用主播 CSRF 仍被拒绝', cross.status === 403 || cross.status === 303);

    const logoutPage = await alice.page('/me');
    const logout = await alice.post('/logout', { _csrf: logoutPage.csrf });
    check('退出登录 303', logout.status === 303);
    const after = await alice.request('/me');
    check('退出后 /me 跳登录', after.status === 303 && locationOf(after).startsWith('/login'));
  }

  /* ---------- 10 持久化与安全 ---------- */
  console.log('\n10 数据库持久化与密码材料');
  {
    const db = new DatabaseSync(dataFile, { readOnly: true });
    const accounts = db
      .prepare('SELECT username, password_hash, salt, security_question, security_answer_hash FROM accounts')
      .all();
    check('账号已落库', accounts.length >= 2);
    const aliceRow = accounts.find((row) => row.username === 'alice');
    check('保存的是哈希不是明文', Boolean(aliceRow) && aliceRow.password_hash !== 'user123');
    check('哈希长度为 64 位 hex', Boolean(aliceRow) && /^[0-9a-f]{64}$/.test(aliceRow.password_hash));
    check('保存了盐', Boolean(aliceRow) && aliceRow.salt.length === 32);

    const streamerRow = accounts.find((row) => row.username === ROOM_ID);
    check('安全问题已落库', Boolean(streamerRow) && Boolean(streamerRow.security_question));
    check(
      '安全答案保存的是哈希不是明文',
      Boolean(streamerRow) &&
        streamerRow.security_answer_hash !== 'default' &&
        /^[0-9a-f]{64}$/.test(streamerRow.security_answer_hash)
    );

    const sessions = db.prepare('SELECT id FROM sessions').all();
    check('会话表只存哈希', sessions.length > 0 && sessions.every((row) => /^[0-9a-f]{64}$/.test(row.id)));

    const cards = db.prepare('SELECT granted, remaining, held FROM cards').all();
    check('次数卡已落库', cards.length >= 1);
    check('次数没有被扣成负数', cards.every((row) => row.remaining >= 0 && row.held >= 0));

    const ledger = db.prepare('SELECT type, amount FROM ledger').all();
    check('流水已落库', ledger.length >= 2);
    check('流水包含发放与核销记录', ledger.some((row) => row.type === 'grant') && ledger.some((row) => row.type === 'redeem'));
    db.close();
  }

  /* ---------- 11 文案系统 ---------- */
  console.log('\n11 文案集中管理');
  {
    const { CONTENT } = await import('../src/content.js');
    check('content.js 可导入', Boolean(CONTENT));
    check('首页文案存在', Boolean(CONTENT.home?.titleA));
    check('导航文案存在', Boolean(CONTENT.nav?.home));
    check('错误页文案存在', Boolean(CONTENT.errors?.statusTitles?.[404]));
    const home = await new Client().page('/');
    check('页面使用 content.js 的标题', home.html.includes(CONTENT.home.titleB));
  }

  /* ---------- 12 安全问题与密码找回 ---------- */
  console.log('\n12 安全问题、修改与密码找回');
  {
    const page = await xingye.page('/streamer/settings');
    check('设置页显示当前安全问题', page.html.includes('默认问题'));
    check('设置页有更改安全问题入口', page.html.includes('href="/streamer/security"'));

    const direct = await xingye.page('/streamer/security/new');
    check(
      '未验证原答案不能直接进第 2 层',
      direct.response.status === 303 && locationOf(direct.response) === '/streamer/security'
    );

    const start = await xingye.page('/streamer/security');
    check('第 1 层 200', start.response.status === 200);
    check('第 1 层显示原问题', start.html.includes('默认问题'));
    check('第 1 层提交到验证接口', start.html.includes('action="/streamer/security/verify"'));

    const wrong = await xingye.post('/streamer/security/verify', {
      _csrf: start.csrf,
      answer: '错误答案'
    });
    check(
      '原答案错误时退回第 1 层',
      wrong.status === 303 && locationOf(wrong) === '/streamer/security'
    );
    const afterWrong = await xingye.page('/streamer/security');
    check('错误提示可见', afterWrong.html.includes('答案不正确'));
    check('错误结果交给全局结果层', afterWrong.html.includes('data-toast'));
    check('错误后原问题仍在', afterWrong.html.includes('默认问题'));

    const right = await xingye.post('/streamer/security/verify', {
      _csrf: afterWrong.csrf,
      answer: 'default'
    });
    check(
      '原答案正确时进入第 2 层',
      right.status === 303 && locationOf(right) === '/streamer/security/new'
    );
    const second = await xingye.page('/streamer/security/new');
    check('第 2 层 200', second.response.status === 200);
    check('第 2 层提交到更新接口', second.html.includes('action="/streamer/security/update"'));

    const changed = await xingye.post('/streamer/security/update', {
      _csrf: second.csrf,
      question: '我最喜欢的颜色是什么？',
      answer: '蓝色',
      answer2: '蓝色'
    });
    check(
      '确认后回到后台主界面',
      changed.status === 303 && locationOf(changed) === '/streamer'
    );
    const afterChange = await xingye.page('/streamer/settings');
    check('新问题已显示', afterChange.html.includes('我最喜欢的颜色是什么？'));

    const assets = await new Client().request('/assets/app.js');
    const script = await assets.text();
    check('结果层脚本存在', script.includes('result-overlay') && script.includes('1200'));

    const guest = new Client();
    const forgot = await guest.page('/forgot?role=streamer');
    check('找回页 200', forgot.response.status === 200);
    check('找回页显示安全问题', forgot.html.includes('我最喜欢的颜色是什么？'));
    check('找回页有答案输入框', forgot.html.includes('name="answer"'));

    const badAnswer = await resetPassword(guest, { answer: '红色', newPassword: 'newpass123' });
    check(
      '答案错误不能重置',
      badAnswer.status === 303 && locationOf(badAnswer).startsWith('/forgot?role=streamer')
    );
    const stillOld = await login(new Client(), ROOM_ID, 'default');
    check('答案错误后旧密码仍可用', stillOld.status === 303 && locationOf(stillOld) === '/streamer');

    const goodAnswer = await resetPassword(guest, { answer: '蓝色', newPassword: 'newpass123' });
    check('答案正确后重置密码', goodAnswer.status === 303 && locationOf(goodAnswer) === '/login');

    const oldSession = await xingye.request('/streamer');
    check(
      '重置后旧会话失效',
      oldSession.status === 303 && locationOf(oldSession).startsWith('/login')
    );

    const oldPassword = await login(new Client(), ROOM_ID, 'default');
    check(
      '重置后旧密码失效',
      oldPassword.status === 303 && locationOf(oldPassword).startsWith('/login')
    );

    const fresh = new Client();
    const newPassword = await login(fresh, ROOM_ID, 'newpass123');
    check('新密码可以登录', newPassword.status === 303 && locationOf(newPassword) === '/streamer');
    const freshPage = await fresh.page('/streamer');
    check('新密码登录后后台 200', freshPage.response.status === 200);
  }
  /* ---------- 13 服务自动移除与发放冻结 ---------- */
  console.log('\n13 服务自动移除与发放冻结');
  {
    // 第 12 节把主播密码重置成了 newpass123，旧 xingye 会话已经失效。
    const fresh = new Client();
    const relogin = await login(fresh, ROOM_ID, 'newpass123');
    check('新密码重新登录用于新功能测试', relogin.status === 303 && locationOf(relogin) === '/streamer');

    // 第 09 节把观众客户端退出了，这里重新登录后再测余额。
    const aliceRelogin = await login(alice, 'alice', 'user123');
    check('观众重新登录用于余额测试', aliceRelogin.status === 303 && locationOf(aliceRelogin) === '/me');

    const escRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const serviceIdByName = (html, name) =>
      html.match(new RegExp(`<h3>${escRe(name)}</h3>[\\s\\S]*?action="/streamer/services/([^/]+)/toggle"`))?.[1] ||
      '';
    const availableOf = (html) =>
      [...html.matchAll(/my-balance-main"><strong>(\d+)</g)].reduce((sum, match) => sum + Number(match[1]), 0);
    const createService = async (client, name, priceNote) => {
      const page = await client.page('/streamer/services');
      const response = await client.post('/streamer/services', {
        _csrf: page.csrf,
        name,
        description: '自动测试服务',
        priceNote
      });
      const after = await client.page('/streamer/services');
      const id =
        serviceIdByName(after.html, name) ||
        after.html.match(/action="\/streamer\/services\/([^/]+)\/toggle"/)?.[1] ||
        '';
      return { response, id, html: after.html };
    };

    // 两个时长互相独立，并且能保存
    const settingsPage = await fresh.page('/streamer/settings');
    const saved = await fresh.post('/streamer/settings/timers', {
      _csrf: settingsPage.csrf,
      serviceRemoveSeconds: '7',
      grantFreezeSeconds: '11'
    });
    check('保存两个独立时长 303', saved.status === 303 && locationOf(saved) === '/streamer/settings');
    const settingsAfter = await fresh.page('/streamer/settings');
    check(
      '下架时长独立保存',
      /name="serviceRemoveSeconds"[^>]*value="7"/.test(settingsAfter.html)
    );
    check(
      '冻结时长独立保存',
      /name="grantFreezeSeconds"[^>]*value="11"/.test(settingsAfter.html)
    );

    // 自动移除：把下架时长设为 1 秒
    const timers = await fresh.page('/streamer/settings');
    await fresh.post('/streamer/settings/timers', {
      _csrf: timers.csrf,
      serviceRemoveSeconds: '1',
      grantFreezeSeconds: '0'
    });
    const auto = await createService(fresh, '自动移除测试服务', '自动移除价格');
    check('自动移除测试服务已发布', auto.response.status === 303 && Boolean(auto.id));
    const beforeOff = await fresh.page('/streamer/services');
    await fresh.post(`/streamer/services/${auto.id}/toggle`, { _csrf: beforeOff.csrf });
    const offPage = await fresh.page('/streamer/services');
    check('下架后显示倒计时', offPage.html.includes('1 秒后自动移除'));
    check('下架结果有独立提示', offPage.html.includes('服务已下架，将在 1 秒后自动移除'));
    check('下架结果不是通用失败提示', !offPage.html.includes('操作失败，请稍后重试'));
    check('下架后显示立即移除入口', offPage.html.includes(`/streamer/services/${auto.id}/remove`));
    await delay(1300);
    const afterSweep = await fresh.page('/streamer/services');
    check('到期后服务自动移除', !afterSweep.html.includes('自动移除测试服务'));
    const guestAfterSweep = await new Client().page('/');
    check('自动移除后首页不再出现', !guestAfterSweep.html.includes('自动移除价格'));

    // 二次确认后立即移除
    const timers2 = await fresh.page('/streamer/settings');
    await fresh.post('/streamer/settings/timers', {
      _csrf: timers2.csrf,
      serviceRemoveSeconds: '30',
      grantFreezeSeconds: '0'
    });
    const immediate = await createService(fresh, '立即移除测试服务', '立即移除价格');
    check('立即移除测试服务已发布', immediate.response.status === 303 && Boolean(immediate.id));
    const confirmPage = await fresh.page(`/streamer/services/${immediate.id}/remove`);
    check('立即移除有二次确认页', confirmPage.response.status === 200 && confirmPage.html.includes('确认移除'));
    const removed = await fresh.post(`/streamer/services/${immediate.id}/remove`, {
      _csrf: confirmPage.csrf
    });
    check('确认后立即移除 303', removed.status === 303);
    const manageAfterRemove = await fresh.page('/streamer/services');
    check('立即移除后管理页不再显示', !manageAfterRemove.html.includes('立即移除测试服务'));
    const gonePage = await fresh.page(`/streamer/services/${immediate.id}/remove`);
    check('已移除服务的确认页 404', gonePage.response.status === 404);

    // 冻结发放：先冻结、收回，再冻结、自动到账
    const timers3 = await fresh.page('/streamer/settings');
    await fresh.post('/streamer/settings/timers', {
      _csrf: timers3.csrf,
      serviceRemoveSeconds: '30',
      grantFreezeSeconds: '2'
    });
    const grantsPage = await fresh.page('/streamer/grants');
    const option = grantsPage.html.match(/<option value="([^"]+)"/)?.[1] || '';
    check('冻结测试能取到服务', Boolean(option));

    const aliceBefore = await alice.page('/me');
    const beforeBalance = availableOf(aliceBefore.html);
    const frozenGrant = await fresh.post('/streamer/grants', {
      _csrf: grantsPage.csrf,
      serviceId: option,
      target: alice.uid,
      amount: '2',
      note: '冻结收回测试'
    });
    check('冻结发放 303', frozenGrant.status === 303);
    const frozenPage = await fresh.page('/streamer/grants');
    check('发放后显示冻结中', frozenPage.html.includes('冻结收回测试') && frozenPage.html.includes('冻结中'));
    check('发放结果有独立提示', frozenPage.html.includes('次数已发放，可在2秒后收回，确认无误后再执行下一步操作。'));
    check('发放结果不是通用失败提示', !frozenPage.html.includes('操作失败，请稍后重试'));
    check('冻结记录有倒计时', frozenPage.html.includes('2 秒后自动到账'));
    const aliceFrozen = await alice.page('/me');
    check('冻结期间不到账', availableOf(aliceFrozen.html) === beforeBalance);
    const grantId = frozenPage.html.match(/action="\/streamer\/grants\/([^/]+)\/reclaim"/)?.[1] || '';
    check('能解析出冻结发放 id', Boolean(grantId));
    const reclaimed = await fresh.post(`/streamer/grants/${grantId}/reclaim`, { _csrf: frozenPage.csrf });
    check('收回冻结发放 303', reclaimed.status === 303);
    const afterReclaim = await fresh.page('/streamer/grants');
    check('收回后状态为已收回', afterReclaim.html.includes('已收回'));
    check('收回结果有独立提示', afterReclaim.html.includes('已收回这次发放，次数没有发给观众。'));
    const aliceReclaimed = await alice.page('/me');
    check('收回后余额不变', availableOf(aliceReclaimed.html) === beforeBalance);

    const freshGrants = await fresh.page('/streamer/grants');
    const secondGrant = await fresh.post('/streamer/grants', {
      _csrf: freshGrants.csrf,
      serviceId: option,
      target: alice.uid,
      amount: '2',
      note: '冻结自动到账测试'
    });
    check('第二次冻结发放 303', secondGrant.status === 303);
    const secondFrozen = await fresh.page('/streamer/grants');
    check('第二次发放先冻结', secondFrozen.html.includes('冻结自动到账测试') && secondFrozen.html.includes('冻结中'));
    await delay(2300);
    const released = await fresh.page('/streamer/grants');
    check('到期后自动到账', released.html.includes('已到账'));
    const aliceAfterRelease = await alice.page('/me');
    check(
      '自动到账后余额增加 2',
      availableOf(aliceAfterRelease.html) === beforeBalance + 2,
      `before=${beforeBalance} after=${availableOf(aliceAfterRelease.html)}`
    );

    // 立即确认发放
    const releasePage = await fresh.page('/streamer/grants');
    const third = await fresh.post('/streamer/grants', {
      _csrf: releasePage.csrf,
      serviceId: option,
      target: alice.uid,
      amount: '1',
      note: '立即确认发放测试'
    });
    check('第三次冻结发放 303', third.status === 303);
    const pendingRelease = await fresh.page('/streamer/grants');
    const releaseId = pendingRelease.html.match(/action="\/streamer\/grants\/([^/]+)\/release"/)?.[1] || '';
    check('能解析出确认发放 id', Boolean(releaseId));
    const releasedNow = await fresh.post(`/streamer/grants/${releaseId}/release`, {
      _csrf: pendingRelease.csrf
    });
    check('主播确认发放 303', releasedNow.status === 303);
    const afterReleaseNow = await fresh.page('/streamer/grants');
    check('确认后立即到账', afterReleaseNow.html.includes('已到账'));
    check('确认发放结果有独立提示', afterReleaseNow.html.includes('已确认发放，次数已到账。'));
    const aliceFinal = await alice.page('/me');
    check(
      '确认发放后余额增加 1',
      availableOf(aliceFinal.html) === beforeBalance + 3,
      `before=${beforeBalance} after=${availableOf(aliceFinal.html)}`
    );

    // 移除服务：清理观众剩余次数，并在观众下次打开页面时弹一次通知
    const cleanTimers = await fresh.page('/streamer/settings');
    await fresh.post('/streamer/settings/timers', {
      _csrf: cleanTimers.csrf,
      serviceRemoveSeconds: '30',
      grantFreezeSeconds: '0'
    });
    const cleanSvc = await createService(fresh, '清理通知测试服务', '清理价格');
    check('清理通知测试服务已发布', cleanSvc.response.status === 303 && Boolean(cleanSvc.id), `id=${cleanSvc.id}`);
    const cleanGrants = await fresh.page('/streamer/grants');
    const cleanGrant = await fresh.post('/streamer/grants', {
      _csrf: cleanGrants.csrf,
      serviceId: cleanSvc.id,
      target: alice.uid,
      amount: '3',
      note: '清理通知测试'
    });
    check('清理测试次数已发放', cleanGrant.status === 303);
    const cleanGrantsAfter = await fresh.page('/streamer/grants');
    check('冻结为 0 时发放也有独立提示', cleanGrantsAfter.html.includes('次数已直接发给'));
    const aliceCleanCard = await alice.page('/me');
    check('清理前观众看到该服务', aliceCleanCard.html.includes('清理通知测试服务'));

    const cleanConfirm = await fresh.page(`/streamer/services/${cleanSvc.id}/remove`);
    check('清理测试服务有移除确认页', cleanConfirm.response.status === 200);
    const cleanRemoved = await fresh.post(`/streamer/services/${cleanSvc.id}/remove`, {
      _csrf: cleanConfirm.csrf
    });
    check('清理测试服务已移除', cleanRemoved.status === 303);

    const aliceAfterClean = await alice.page('/me');
    check('移除后观众不再看到该服务的次数卡', !aliceAfterClean.html.includes('清理价格'));
    check(
      '移除后观众收到站内通知弹窗',
      aliceAfterClean.html.includes('data-notice-modal') && aliceAfterClean.html.includes('服务已移除')
    );
    check('通知写明剩余次数已清除', aliceAfterClean.html.includes('剩余 3 次已一并清除'));

    const aliceAfterNotice = await alice.page('/me');
    check('通知只弹一次', !aliceAfterNotice.html.includes('data-notice-modal'));
  }

  /* ---------- 14 观众账号设置、主播观众备注、注销 ---------- */
  console.log('\n14 观众账号设置与主播观众备注');
  {
    const fresh = new Client();
    await login(fresh, ROOM_ID, 'newpass123');
    const settings = await alice.page('/me/settings');
    check('观众设置页 200', settings.response.status === 200);
    check('设置页有用户名表单', settings.html.includes('action="/me/settings/username"'));
    check('设置页有安全问题表单', settings.html.includes('action="/me/settings/security"'));
    check('设置页有注销入口', settings.html.includes('href="/me/delete"'));

    const renamed = await alice.post('/me/settings/username', {
      _csrf: settings.csrf,
      username: 'alice2'
    });
    check('修改用户名 303', renamed.status === 303 && locationOf(renamed) === '/me/settings');
    const afterRename = await alice.page('/me/settings');
    check('新用户名生效', afterRename.html.includes('alice2'));
    const oldNameLogin = await login(new Client(), 'alice', 'user123');
    check('旧用户名不能登录', oldNameLogin.status === 303 && locationOf(oldNameLogin).startsWith('/login'));
    const alice2 = new Client();
    const newNameLogin = await login(alice2, 'alice2', 'user123');
    check('新用户名可以登录', newNameLogin.status === 303 && locationOf(newNameLogin) === '/me');

    const alice2Settings = await alice2.page('/me/settings');
    const wrongCurrent = await alice2.post('/me/settings/security', {
      _csrf: alice2Settings.csrf,
      currentAnswer: '错误答案',
      question: '新的安全问题？',
      answer: '新答案',
      answer2: '新答案'
    });
    check('改安全问题要答对原答案', wrongCurrent.status === 303 && locationOf(wrongCurrent) === '/me/settings');
    const afterWrongCurrent = await alice2.page('/me/settings');
    check('答错后原问题保留', afterWrongCurrent.html.includes('你的昵称是什么？'));

    const changedSecurity = await alice2.post('/me/settings/security', {
      _csrf: afterWrongCurrent.csrf,
      currentAnswer: '阿狸',
      question: '新的安全问题？',
      answer: '新答案',
      answer2: '新答案'
    });
    check('答对后修改安全问题 303', changedSecurity.status === 303);
    const afterSecurity = await alice2.page('/me/settings');
    check('新安全问题生效', afterSecurity.html.includes('新的安全问题？'));

    const forgotUser = await new Client().page('/forgot?role=user&identifier=alice2');
    check('观众找回页 200', forgotUser.response.status === 200);
    check('观众找回页显示新问题', forgotUser.html.includes('新的安全问题？'));
    const badUserReset = await resetPassword(new Client(), {
      role: 'user',
      identifier: 'alice2',
      answer: '错误答案',
      newPassword: 'alicepass'
    });
    check(
      '观众答案错误不能重置',
      badUserReset.status === 303 && locationOf(badUserReset).startsWith('/forgot?role=user')
    );
    const goodUserReset = await resetPassword(new Client(), {
      role: 'user',
      identifier: 'alice2',
      answer: '新答案',
      newPassword: 'alicepass'
    });
    check('观众答案正确可以重置', goodUserReset.status === 303 && locationOf(goodUserReset) === '/login');
    const oldAlicePassword = await login(new Client(), 'alice2', 'user123');
    check('观众旧密码失效', oldAlicePassword.status === 303 && locationOf(oldAlicePassword).startsWith('/login'));
    const aliceByNewPassword = new Client();
    const aliceNewLogin = await login(aliceByNewPassword, 'alice2', 'alicepass');
    check('观众新密码可以登录', aliceNewLogin.status === 303 && locationOf(aliceNewLogin) === '/me');

    const viewers = await fresh.page('/streamer/viewers');
    check('主播观众页 200', viewers.response.status === 200);
    check('观众页显示观众', viewers.html.includes('alice2') && viewers.html.includes(alice.uid));
    const viewerAccountId =
      viewers.html.match(/action="\/streamer\/viewers\/([^/]+)\/note"/)?.[1] || '';
    check('能解析出观众账号 id', Boolean(viewerAccountId));
    const noteSaved = await fresh.post(`/streamer/viewers/${viewerAccountId}/note`, {
      _csrf: viewers.csrf,
      note: '老观众，优先安排'
    });
    check('主播写观众备注 303', noteSaved.status === 303);
    const viewersAfter = await fresh.page('/streamer/viewers');
    check('备注显示在主播页', viewersAfter.html.includes('老观众，优先安排'));
    const viewerCannotSeeNote = await aliceByNewPassword.page('/me');
    check('观众看不到主播备注', !viewerCannotSeeNote.html.includes('老观众，优先安排'));

    const deletePage = await aliceByNewPassword.page('/me/delete');
    check('注销确认页 200', deletePage.response.status === 200);
    const badDelete = await aliceByNewPassword.post('/me/delete', {
      _csrf: deletePage.csrf,
      username: 'alice2',
      confirmText: '不注销'
    });
    check('确认句错误不能注销', badDelete.status === 303 && locationOf(badDelete) === '/me/delete');
    const stillThere = await aliceByNewPassword.page('/me');
    check('注销失败后账号仍可用', stillThere.response.status === 200);

    const goodDelete = await aliceByNewPassword.post('/me/delete', {
      _csrf: deletePage.csrf,
      username: 'alice2',
      confirmText: '我要注销账号。'
    });
    check('确认后注销 303', goodDelete.status === 303 && locationOf(goodDelete) === '/');
    const afterDeleteLogin = await login(new Client(), 'alice2', 'alicepass');
    check('注销后不能登录', afterDeleteLogin.status === 303 && locationOf(afterDeleteLogin).startsWith('/login'));
    const viewersAfterDelete = await fresh.page('/streamer/viewers');
    check('注销后从观众页消失', !viewersAfterDelete.html.includes(alice.uid));
  }
} catch (error) {
  failed += 1;
  console.error('\n测试运行出错：', error);
} finally {
  cleanup();
}

console.log(`\n结果：${passed} 项通过，${failed} 项失败`);
if (failures.length) {
  console.log('\n失败项：');
  for (const item of failures) console.log(`  - ${item}`);
}
process.exit(failed ? 1 : 0);
