import { ensureSchema } from './db.js';
import {
  AUTH_ITERATIONS,
  createSecurityTicket,
  verifySecurityTicket
} from './auth.js';
import { configFromEnv } from './config.js';
import * as domain from './domain.js';
import { CONTENT as C, fmt } from './content.js';
import {
  homePage,
  guidePage,
  loginPage,
  registerPage,
  forgotPage,
  userDashboardPage,
  userRequestsPage,
  userSettingsPage,
  userDeletePage,
  streamerOverviewPage,
  streamerServicesPage,
  streamerServiceRemovePage,
  streamerGrantsPage,
  streamerReviewsPage,
  streamerSettingsPage,
  streamerSecurityStartPage,
  streamerSecurityNewPage,
  streamerViewersPage,
  errorPage
} from './views/index.js';

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};

const schemaReady = new WeakSet();

async function ensure(db) {
  if (schemaReady.has(db)) return;
  await ensureSchema(db);
  schemaReady.add(db);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function cookie(name, value, { maxAge, httpOnly = true, secure = false } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax'];
  if (httpOnly) parts.push('HttpOnly');
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function randomToken(length = 24) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

function flashCookie(text, tone) {
  return cookie('bc_flash', JSON.stringify([{ message: text, type: tone }]), { maxAge: 30 });
}

function readFlash(cookies) {
  const raw = cookies.bc_flash;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 2) : [];
  } catch {
    return [];
  }
}

function errorPageResponse(ctx, status, message) {
  const html = errorPage({
    status,
    message,
    account: ctx.account,
    streamer: ctx.streamer,
    csrf: ctx.csrf,
    flashes: ctx.flashes
  });
  return htmlResponse(html, status, ctx);
}

function htmlResponse(html, status, ctx) {
  const headers = new Headers(SECURITY_HEADERS);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  let body = html;
  const siteName = ctx?.config?.siteName;
  if (siteName && siteName !== 'StreamerConnect') body = body.replaceAll('StreamerConnect', siteName);
  const siteHost = ctx?.config?.siteHost;
  if (siteHost) body = body.replaceAll('你的域名', siteHost);
  for (const value of ctx.setCookies) headers.append('Set-Cookie', value);
  return new Response(body, { status, headers });
}

function jsonResponse(data, status = 200, ctx = null) {
  const headers = new Headers(SECURITY_HEADERS);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  if (ctx) for (const value of ctx.setCookies) headers.append('Set-Cookie', value);
  return new Response(JSON.stringify(data), { status, headers });
}

function redirect(location, ctx) {
  const headers = new Headers(SECURITY_HEADERS);
  headers.set('Location', location);
  headers.set('Cache-Control', 'no-store');
  for (const value of ctx.setCookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 303, headers });
}

function flash(ctx, text, tone = 'ok') {
  ctx.setCookies.push(flashCookie(text, tone));
}

function privateRoomId(ctx) {
  const env = ctx.env;
  if (env.PRIVATE_MODE === '1' || env.PRIVATE_MODE === 'true') return String(env.ROOM_ID || '');
  return '';
}

function visibleRooms(ctx, rooms) {
  const roomId = privateRoomId(ctx);
  return roomId ? rooms.filter((room) => room.roomId === roomId) : rooms;
}

function badNext(next) {
  return !next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\');
}

async function readForm(request) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > 64 * 1024) throw new domain.AppError('提交内容过长。', 413);
  try {
    return await request.formData();
  } catch {
    throw new domain.AppError('表单格式不正确，请刷新页面后重试。', 400);
  }
}

function text(form, name, max = 500) {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function isSameOrigin(request, url) {
  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      if (new URL(origin).host !== url.host) return false;
    } catch {
      return false;
    }
  }
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  return true;
}

function verifyCsrf(ctx, form) {
  const got = text(form, '_csrf', 200);
  if (!ctx.csrf || !got || got !== ctx.csrf) {
    throw new domain.AppError('页面已过期，请刷新页面后重新提交。', 403);
  }
}

function requireUser(ctx) {
  if (!ctx.account) {
    throw new RedirectError(`/login?next=${encodeURIComponent(ctx.url.pathname)}`);
  }
  if (ctx.account.role !== 'user') throw new RedirectError('/streamer');
}

function requireStreamer(ctx) {
  if (!ctx.account) {
    throw new RedirectError(`/login?next=${encodeURIComponent(ctx.url.pathname)}`);
  }
  if (ctx.account.role !== 'streamer') throw new RedirectError('/me');
}

class RedirectError extends Error {
  constructor(location) {
    super(location);
    this.location = location;
  }
}

async function attempt(ctx, backTo, fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof RedirectError) return redirect(err.location, ctx);
    if (err instanceof domain.AppError) {
      flash(ctx, err.message, 'bad');
      return redirect(backTo, ctx);
    }
    console.error(err);
    flash(ctx, '操作失败，请稍后重试。', 'bad');
    return redirect(backTo, ctx);
  }
}

async function currentAccount(ctx) {
  const session = await domain.sessionAccount(ctx.db, ctx.cookies.bc_sid);
  if (session) {
    ctx.account = session.account;
    ctx.sessionCsrf = session.csrf;
    ctx.streamer = session.account.role === 'streamer' ? session.account : null;
  }
  ctx.flashes = readFlash(ctx.cookies);
  if (ctx.cookies.bc_flash) ctx.setCookies.push(cookie('bc_flash', '', { maxAge: 0 }));

  if (ctx.account) {
    ctx.csrf = ctx.sessionCsrf;
    // 观众登录后第一次打开页面时，把未读通知带进页面并标为已读。
    // 只对 GET 做这件事，避免表单 POST 把还没看到的通知提前吃掉。
    if (ctx.account.role === 'user' && ctx.request.method === 'GET') {
      const notifications = await domain.unreadNotifications(ctx.db, ctx.account.id);
      if (notifications.length) {
        ctx.account = { ...ctx.account, notifications };
        await domain.markNotificationsRead(ctx.db, notifications.map((n) => n.id));
      }
    }
  } else {
    let csrf = ctx.cookies.bc_csrf;
    if (!csrf) {
      csrf = randomToken(18);
      ctx.setCookies.push(cookie('bc_csrf', csrf, { maxAge: 7 * 86400 }));
    }
    ctx.csrf = csrf;
  }
}

async function route(ctx) {
  const { request, url, db } = ctx;
  const path = url.pathname;
  const method = request.method;

  if (path.startsWith('/assets/')) {
    if (!ctx.env.ASSETS) return errorPageResponse(ctx, 404, '页面不存在');
    return ctx.env.ASSETS.fetch(request);
  }

  if (path === '/favicon.ico') {
    return Response.redirect(new URL('/assets/favicon.svg', url), 302);
  }

  if (path === '/api/health') {
    return jsonResponse({ ok: true, runtime: 'cloudflare-workers', time: new Date().toISOString() }, 200, ctx);
  }

  if (path === '/api/auth/salt') {
    const identifier = url.searchParams.get('identifier') || '';
    const data = await domain.saltFor(db, identifier, ctx.env.AUTH_PEPPER);
    return jsonResponse({ salt: data.salt, iterations: AUTH_ITERATIONS }, 200, ctx);
  }

  if (method === 'GET' && path === '/') {
    const profile = await domain.soleStreamer(db);
    let services = [];
    let stats = {};
    let cardByService = new Map();
    if (profile) {
      [services, stats] = await Promise.all([
        domain.publicServices(db, profile.id),
        domain.statsForStreamer(db, profile.id)
      ]);
      if (ctx.account?.role === 'user') {
        const cards = await domain.cardsForUser(db, ctx.account.id);
        cardByService = new Map(cards.map((c) => [c.serviceId, c]));
      }
    }
    return htmlResponse(
      homePage({
        account: ctx.account,
        streamer: profile,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        services,
        cardByService,
        stats,
        hasStreamer: Boolean(profile)
      }),
      200,
      ctx
    );
  }

  if (method === 'GET' && path === '/rooms') {
    return redirect('/', ctx);
  }

  const roomMatch = path.match(/^\/room\/([^/]+)$/);
  if (method === 'GET' && roomMatch) {
    const roomId = decodeURIComponent(roomMatch[1]);
    const profile = await domain.soleStreamer(db);
    if (profile && profile.roomId === roomId) return redirect('/', ctx);
    return errorPageResponse(ctx, 404, '没有找到这个直播间');
  }

  if (method === 'GET' && path === '/guide') {
    return htmlResponse(
      guidePage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes
      }),
      200,
      ctx
    );
  }

  if (path === '/setup') {
    return redirect('/login', ctx);
  }

  if (method === 'GET' && path === '/login') {
    if (ctx.account) return redirect(ctx.account.role === 'streamer' ? '/streamer' : '/me', ctx);
    const next = url.searchParams.get('next') || '';
    return htmlResponse(
      loginPage({
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        next: badNext(next) ? '' : next,
        identifier: '',
        error: ''
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/login') {
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    const identifier = text(form, 'identifier', 40);
    const verifier = text(form, 'verifier', 64);
    const next = text(form, 'next', 200);
    return attempt(ctx, `/login${badNext(next) ? '' : `?next=${encodeURIComponent(next)}`}`, async () => {
      const account = await domain.authenticate(db, identifier, verifier, ctx.env.AUTH_PEPPER);
      if (!account) throw new domain.AppError('账号或密码不正确。', 401);
      const session = await domain.createSession(db, account.id);
      ctx.setCookies.push(cookie('bc_sid', session.token, { maxAge: 7 * 86400, secure: url.protocol === 'https:' }));
      flash(ctx, `欢迎回来，${account.displayName}`, 'ok');
      return redirect(badNext(next) ? (account.role === 'streamer' ? '/streamer' : '/me') : next, ctx);
    });
  }

  if (method === 'GET' && path === '/forgot') {
    if (ctx.account) return redirect(ctx.account.role === 'streamer' ? '/streamer/settings' : '/me/settings', ctx);
    const role = url.searchParams.get('role') === 'streamer' ? 'streamer' : 'user';
    const identifier = String(url.searchParams.get('identifier') || '')
      .trim()
      .slice(0, 20);
    const streamer = await domain.soleStreamer(db);
    const account =
      role === 'user' && identifier
        ? await domain.forgotQuestion(db, { role: 'user', identifier })
        : null;
    return htmlResponse(
      forgotPage({
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        role,
        identifier,
        account,
        streamer
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/forgot') {
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    const role = text(form, 'role', 10) === 'streamer' ? 'streamer' : 'user';
    const identifier = text(form, 'identifier', 40);
    const backTo = `/forgot?role=${role}${identifier ? `&identifier=${encodeURIComponent(identifier)}` : ''}`;
    return attempt(ctx, backTo, async () => {
      await domain.resetPasswordWithAnswer(
        db,
        {
          role,
          identifier,
          answer: text(form, 'answer', 100),
          verifier: text(form, 'verifier', 64)
        },
        ctx.env.AUTH_PEPPER
      );
      flash(ctx, '密码已重置，请用新密码登录。', 'ok');
      return redirect('/login', ctx);
    });
  }

  if (method === 'GET' && path === '/register') {
    if (ctx.account) return redirect(ctx.account.role === 'streamer' ? '/streamer' : '/me', ctx);
    const hasStreamer = await domain.hasStreamer(db);
    return htmlResponse(
      registerPage({
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        values: {},
        error: '',
        hasStreamer,
        allowRegistration: ctx.config.allowViewerRegistration
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/register') {
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/register', async () => {
      if (!(await domain.hasStreamer(db))) {
        throw new domain.AppError('站点还没有初始化主播账号，请稍后刷新重试。', 409);
      }
      if (!ctx.config.allowViewerRegistration) {
        throw new domain.AppError('站点暂时关闭了观众注册。', 403);
      }
      const account = await domain.register(
        db,
        {
          role: 'user',
          username: text(form, 'username', 20),
          displayName: text(form, 'displayName', 20),
          verifier: text(form, 'verifier', 64),
          salt: text(form, 'salt', 64),
          securityQuestion: text(form, 'securityQuestion', 80),
          securityAnswer: text(form, 'securityAnswer', 100)
        },
        ctx.env.AUTH_PEPPER
      );
      if (!account) throw new domain.AppError('注册失败，请重试。', 500);
      const session = await domain.createSession(db, account.id);
      ctx.setCookies.push(cookie('bc_sid', session.token, { maxAge: 7 * 86400, secure: url.protocol === 'https:' }));
      flash(ctx, '注册成功，欢迎加入。', 'ok');
      return redirect('/me', ctx);
    });
  }

  if (method === 'POST' && path === '/logout') {
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    await domain.destroySession(db, ctx.cookies.bc_sid);
    ctx.setCookies.push(cookie('bc_sid', '', { maxAge: 0 }));
    flash(ctx, '已退出登录。', 'ok');
    return redirect('/', ctx);
  }

  if (method === 'GET' && path === '/me') {
    requireUser(ctx);
    const [cards, allRequests, stats] = await Promise.all([
      domain.cardsForUser(db, ctx.account.id),
      domain.requestsForUser(db, ctx.account.id, ''),
      domain.statsForUser(db, ctx.account.id)
    ]);
    return htmlResponse(
      userDashboardPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        cards,
        requests: allRequests.slice(0, 4),
        stats
      }),
      200,
      ctx
    );
  }

  if (method === 'GET' && path === '/me/requests') {
    requireUser(ctx);
    const status = ['pending', 'approved', 'rejected', 'canceled'].includes(url.searchParams.get('status'))
      ? url.searchParams.get('status')
      : '';
    const [requests, counts] = await Promise.all([
      domain.requestsForUser(db, ctx.account.id, status),
      domain.requestCounts(db, 'user_id', ctx.account.id)
    ]);
    return htmlResponse(
      userRequestsPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        status,
        counts,
        requests
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/me/requests') {
    requireUser(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/me', async () => {
      const req = await domain.createRequest(db, ctx.account, {
        cardId: text(form, 'cardId', 40),
        amount: Number(text(form, 'amount', 6)),
        note: text(form, 'note', 200)
      });
      flash(ctx, `已提交核销申请 ${req.code}，等待主播审核。`, 'ok');
      return redirect('/me/requests', ctx);
    });
  }

  const cancelMatch = path.match(/^\/me\/requests\/([^/]+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    requireUser(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/me/requests', async () => {
      await domain.cancelRequest(db, ctx.account, decodeURIComponent(cancelMatch[1]));
      flash(ctx, '已取消这条核销申请，冻结的次数已退回。', 'ok');
      return redirect('/me/requests', ctx);
    });
  }

  if (method === 'GET' && path === '/me/settings') {
    requireUser(ctx);
    return htmlResponse(
      userSettingsPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/me/settings/username') {
    requireUser(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/me/settings', async () => {
      ctx.account = await domain.updateUsername(db, ctx.account, {
        username: text(form, 'username', 20)
      });
      flash(ctx, '用户名已更新。', 'ok');
      return redirect('/me/settings', ctx);
    });
  }

  if (method === 'POST' && path === '/me/settings/security') {
    requireUser(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/me/settings', async () => {
      ctx.account = await domain.updateSecurity(
        db,
        ctx.account,
        {
          currentAnswer: text(form, 'currentAnswer', 100),
          question: text(form, 'question', 80),
          answer: text(form, 'answer', 100),
          answer2: text(form, 'answer2', 100)
        },
        ctx.env.AUTH_PEPPER
      );
      flash(ctx, '安全问题已更新。', 'ok');
      return redirect('/me/settings', ctx);
    });
  }

  if (method === 'GET' && path === '/me/delete') {
    requireUser(ctx);
    return htmlResponse(
      userDeletePage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/me/delete') {
    requireUser(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/me/delete', async () => {
      await domain.deleteUserAccount(db, ctx.account, {
        username: text(form, 'username', 20),
        confirmText: text(form, 'confirmText', 20)
      });
      ctx.setCookies.push(cookie('bc_sid', '', { maxAge: 0 }));
      flash(ctx, '账号已注销。', 'ok');
      return redirect('/', ctx);
    });
  }

  if (method === 'GET' && path === '/streamer') {
    requireStreamer(ctx);
    const [stats, pending, ledger, services] = await Promise.all([
      domain.statsForStreamer(db, ctx.account.id),
      domain.pendingForStreamer(db, ctx.account.id, 4),
      domain.ledgerForStreamer(db, ctx.account.id, 6),
      domain.servicesForStreamer(db, ctx.account.id)
    ]);
    return htmlResponse(
      streamerOverviewPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        stats,
        pending,
        ledger,
        services
      }),
      200,
      ctx
    );
  }

  if (method === 'GET' && path === '/streamer/services') {
    requireStreamer(ctx);
    const [services, settings] = await Promise.all([
      domain.servicesForStreamer(db, ctx.account.id),
      domain.getSettings(db)
    ]);
    return htmlResponse(
      streamerServicesPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        services,
        settings
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/streamer/services') {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/services', async () => {
      await domain.createService(db, ctx.account.id, {
        name: text(form, 'name', 40),
        description: text(form, 'description', 500),
        priceNote: text(form, 'priceNote', 60)
      });
      flash(ctx, '服务已发布，观众现在可以在你的直播间主页看到。', 'ok');
      return redirect('/streamer/services', ctx);
    });
  }

  const updateMatch = path.match(/^\/streamer\/services\/([^/]+)\/update$/);
  if (method === 'POST' && updateMatch) {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/services', async () => {
      await domain.updateService(db, ctx.account.id, decodeURIComponent(updateMatch[1]), {
        name: text(form, 'name', 40),
        description: text(form, 'description', 500),
        priceNote: text(form, 'priceNote', 60)
      });
      flash(ctx, '服务信息已更新。', 'ok');
      return redirect('/streamer/services', ctx);
    });
  }

  const toggleMatch = path.match(/^\/streamer\/services\/([^/]+)\/toggle$/);
  if (method === 'POST' && toggleMatch) {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/services', async () => {
      const service = await domain.getStreamerService(db, ctx.account.id, decodeURIComponent(toggleMatch[1]));
      if (!service) throw new domain.AppError('服务不存在。', 404);
      const next = !service.active;
      await domain.setServiceActive(db, ctx.account.id, decodeURIComponent(toggleMatch[1]), next);
      if (next) {
        flash(ctx, C.streamer.services.republished, 'ok');
      } else {
        const settings = await domain.getSettings(db);
        flash(
          ctx,
          settings.serviceRemoveSeconds > 0
            ? fmt(C.streamer.services.unpublished, { n: settings.serviceRemoveSeconds })
            : C.streamer.services.unpublishedNow,
          'ok'
        );
      }
      return redirect('/streamer/services', ctx);
    });
  }

  const removeMatch = path.match(/^\/streamer\/services\/([^/]+)\/remove$/);
  if (method === 'GET' && removeMatch) {
    requireStreamer(ctx);
    const service = await domain.getStreamerService(db, ctx.account.id, decodeURIComponent(removeMatch[1]));
    if (!service) return errorPageResponse(ctx, 404, '服务不存在或已经被移除');
    return htmlResponse(
      streamerServiceRemovePage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        service
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && removeMatch) {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/services', async () => {
      await domain.removeServiceNow(db, ctx.account.id, decodeURIComponent(removeMatch[1]));
      flash(ctx, C.streamer.services.removed, 'ok');
      return redirect('/streamer/services', ctx);
    });
  }

  if (method === 'GET' && path === '/streamer/grants') {
    requireStreamer(ctx);
    const [services, cards, ledger, grants] = await Promise.all([
      domain.servicesForStreamer(db, ctx.account.id),
      domain.cardsForStreamer(db, ctx.account.id),
      domain.ledgerForStreamer(db, ctx.account.id, 12),
      domain.grantsForStreamer(db, ctx.account.id, 20)
    ]);
    return htmlResponse(
      streamerGrantsPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        services,
        cards,
        ledger,
        grants
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/streamer/grants') {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/grants', async () => {
      const settings = await domain.getSettings(db);
      const grant = await domain.createGrant(
        db,
        ctx.account,
        {
          serviceId: text(form, 'serviceId', 40),
          target: text(form, 'target', 40),
          amount: Number(text(form, 'amount', 4)),
          note: text(form, 'note', 120)
        },
        settings
      );
      flash(
        ctx,
        grant.frozen
          ? fmt(C.streamer.grants.frozenToast, {
              amount: grant.amount,
              name: grant.targetName,
              seconds: settings.grantFreezeSeconds
            })
          : fmt(C.streamer.grants.releasedToast, { amount: grant.amount, name: grant.targetName }),
        'ok'
      );
      return redirect('/streamer/grants', ctx);
    });
  }

  const grantDecisionMatch = path.match(/^\/streamer\/grants\/([^/]+)\/(release|reclaim)$/);
  if (method === 'POST' && grantDecisionMatch) {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    const action = grantDecisionMatch[2];
    const grantId = decodeURIComponent(grantDecisionMatch[1]);
    return attempt(ctx, '/streamer/grants', async () => {
      if (action === 'release') {
        await domain.releaseGrant(db, ctx.account.id, grantId);
        flash(ctx, C.streamer.grants.releaseDone, 'ok');
      } else {
        await domain.reclaimGrant(db, ctx.account.id, grantId);
        flash(ctx, C.streamer.grants.reclaimDone, 'ok');
      }
      return redirect('/streamer/grants', ctx);
    });
  }

  if (method === 'GET' && path === '/streamer/viewers') {
    requireStreamer(ctx);
    const viewers = await domain.viewersForStreamer(db, ctx.account.id);
    return htmlResponse(
      streamerViewersPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        viewers
      }),
      200,
      ctx
    );
  }

  const viewerNoteMatch = path.match(/^\/streamer\/viewers\/([^/]+)\/note$/);
  if (method === 'POST' && viewerNoteMatch) {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/viewers', async () => {
      await domain.updateViewerNote(
        db,
        ctx.account.id,
        decodeURIComponent(viewerNoteMatch[1]),
        text(form, 'note', 60)
      );
      flash(ctx, C.streamer.viewers.noteSaved, 'ok');
      return redirect('/streamer/viewers', ctx);
    });
  }

  if (method === 'GET' && path === '/streamer/reviews') {
    requireStreamer(ctx);
    const status = ['pending', 'approved', 'rejected', 'canceled'].includes(url.searchParams.get('status'))
      ? url.searchParams.get('status')
      : '';
    const [pending, all, counts] = await Promise.all([
      domain.requestsForStreamer(db, ctx.account.id, 'pending'),
      domain.requestsForStreamer(db, ctx.account.id, ''),
      domain.requestCounts(db, 'streamer_id', ctx.account.id)
    ]);
    // “全部”要包含待审核；之前把 pending 排除掉，导致历史记录里看不到待审核和刚提交的申请。
    const history = status ? all.filter((r) => r.status === status) : all;
    return htmlResponse(
      streamerReviewsPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        status,
        counts,
        pending,
        history
      }),
      200,
      ctx
    );
  }

  const reviewMatch = path.match(/^\/streamer\/reviews\/([^/]+)\/(approve|reject)$/);
  if (method === 'POST' && reviewMatch) {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    const action = reviewMatch[2];
    return attempt(ctx, '/streamer/reviews', async () => {
      await domain.decideRequest(
        db,
        ctx.account,
        decodeURIComponent(reviewMatch[1]),
        action,
        text(form, 'note', 200)
      );
      flash(ctx, action === 'approve' ? '已通过核销，次数已扣除。' : '已驳回申请，冻结的次数已退回。', 'ok');
      return redirect('/streamer/reviews', ctx);
    });
  }

  if (method === 'GET' && path === '/streamer/settings') {
    requireStreamer(ctx);
    const settings = await domain.getSettings(db);
    return htmlResponse(
      streamerSettingsPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        settings
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/streamer/settings/timers') {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/settings', async () => {
      await domain.updateSettings(db, {
        serviceRemoveSeconds: text(form, 'serviceRemoveSeconds', 6),
        grantFreezeSeconds: text(form, 'grantFreezeSeconds', 6)
      });
      flash(ctx, C.streamer.settings.timersSaved, 'ok');
      return redirect('/streamer/settings', ctx);
    });
  }

  if (method === 'POST' && path === '/streamer/settings') {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/settings', async () => {
      ctx.account = await domain.updateStreamerProfile(db, ctx.account.id, {
        roomName: text(form, 'roomName', 24),
        intro: text(form, 'intro', 200)
      });
      ctx.streamer = ctx.account;
      flash(ctx, '直播间资料已保存。', 'ok');
      return redirect('/streamer/settings', ctx);
    });
  }

  /* 改安全问题：第 1 层验证原答案，第 2 层设置新问题。 */
  if (method === 'GET' && path === '/streamer/security') {
    requireStreamer(ctx);
    const verified = await verifySecurityTicket(
      ctx.cookies.bc_sec_ticket,
      ctx.account.id,
      ctx.env.AUTH_PEPPER
    );
    if (verified) {
      flash(ctx, '原问题的答案验证通过，请设置新的安全问题和答案。', 'ok');
      return redirect('/streamer/security/new', ctx);
    }
    if (!ctx.streamer.securityQuestion) {
      flash(ctx, '你还没有设置安全问题，请现在设置。', 'info');
      return redirect('/streamer/security/new', ctx);
    }
    return htmlResponse(
      streamerSecurityStartPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        question: ctx.streamer.securityQuestion
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/streamer/security/verify') {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/security', async () => {
      const ok = await domain.verifyCurrentSecurity(
        db,
        ctx.account.id,
        text(form, 'answer', 100),
        ctx.env.AUTH_PEPPER
      );
      if (!ok) throw new domain.AppError('当前安全问题的答案不正确，请再试一次。', 401);
      const ticket = await createSecurityTicket(ctx.account.id, ctx.env.AUTH_PEPPER);
      ctx.setCookies.push(cookie('bc_sec_ticket', ticket, { maxAge: 600 }));
      return redirect('/streamer/security/new', ctx);
    });
  }

  if (method === 'GET' && path === '/streamer/security/new') {
    requireStreamer(ctx);
    if (ctx.streamer.securityQuestion) {
      const verified = await verifySecurityTicket(
        ctx.cookies.bc_sec_ticket,
        ctx.account.id,
        ctx.env.AUTH_PEPPER
      );
      if (!verified) {
        flash(ctx, '请先回答当前安全问题，再设置新的问题。', 'error');
        return redirect('/streamer/security', ctx);
      }
    }
    return htmlResponse(
      streamerSecurityNewPage({
        account: ctx.account,
        streamer: ctx.streamer,
        csrf: ctx.csrf,
        flashes: ctx.flashes,
        question: ctx.streamer.securityQuestion
      }),
      200,
      ctx
    );
  }

  if (method === 'POST' && path === '/streamer/security/update') {
    requireStreamer(ctx);
    const form = await readForm(request);
    verifyCsrf(ctx, form);
    return attempt(ctx, '/streamer/security/new', async () => {
      if (ctx.streamer.securityQuestion) {
        const verified = await verifySecurityTicket(
          ctx.cookies.bc_sec_ticket,
          ctx.account.id,
          ctx.env.AUTH_PEPPER
        );
        if (!verified) throw new domain.AppError('身份验证已过期，请重新回答当前安全问题。', 403);
      }
      ctx.account = await domain.setSecurity(
        db,
        ctx.account,
        {
          question: text(form, 'question', 80),
          answer: text(form, 'answer', 100),
          answer2: text(form, 'answer2', 100)
        },
        ctx.env.AUTH_PEPPER
      );
      ctx.streamer = ctx.account;
      ctx.setCookies.push(cookie('bc_sec_ticket', '', { maxAge: 0 }));
      flash(ctx, '安全问题已更新。', 'ok');
      return redirect('/streamer', ctx);
    });
  }

  return errorPageResponse(ctx, 404, '页面不存在');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const ctx = {
      request,
      env,
      url,
      db: env.DB,
      config: configFromEnv(env),
      cookies: parseCookies(request.headers.get('Cookie')),
      account: null,
      streamer: null,
      csrf: '',
      flashes: [],
      setCookies: []
    };

    if (!env.AUTH_PEPPER) {
      return new Response('部署缺少 AUTH_PEPPER 环境变量，请先在 Cloudflare 设置 secret。', {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }

    await ensure(env.DB);

    if (!ctx.config.roomId) {
      return new Response('部署缺少 ROOM_ID 环境变量，请先在 Cloudflare 设置主播直播间号。', {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }

    try {
      await domain.bootstrapDefaultStreamer(env.DB, {
        roomId: ctx.config.roomId,
        pepper: env.AUTH_PEPPER
      });
    } catch (err) {
      // 多个 isolate 同时冷启动时，可能同时看到“还没有主播”，其中一个会撞唯一约束；这不算失败。
      if (!(err instanceof domain.AppError && err.status === 409)) {
        console.error('bootstrapDefaultStreamer failed', err);
        return new Response('初始化主播账号失败，请检查 ROOM_ID 和数据库配置。', {
          status: 500,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }
    }

    const allowedRoom = privateRoomId(ctx);
    if (allowedRoom && url.pathname.startsWith('/room/') && url.pathname !== `/room/${allowedRoom}`) {
      await currentAccount(ctx);
      return errorPageResponse(ctx, 404, '页面不存在');
    }

    await currentAccount(ctx);

    try {
      await domain.sweepAutomation(env.DB);
    } catch (err) {
      console.error('sweepAutomation failed', err);
    }

    if (request.method === 'POST' && !isSameOrigin(request, url)) {
      return errorPageResponse(ctx, 403, '请求来源校验失败');
    }

    try {
      const response = await route(ctx);
      return response;
    } catch (err) {
      if (err instanceof RedirectError) return redirect(err.location, ctx);
      if (err instanceof domain.AppError) {
        return errorPageResponse(ctx, err.status || 400, err.message);
      }
      console.error(err);
      return errorPageResponse(ctx, 500, '服务器出了点问题，请稍后重试');
    }
  }
};
