import { CONTENT, fmt } from '../content.js';

const C = CONTENT;

const ICONS = {
  link: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10.6 13.4a4.5 4.5 0 0 0 6.36 0l2.4-2.4a4.5 4.5 0 0 0-6.36-6.36l-1.28 1.28" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/><path d="M13.4 10.6a4.5 4.5 0 0 0-6.36 0l-2.4 2.4a4.5 4.5 0 0 0 6.36 6.36l1.28-1.28" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>`,
  menu: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>`,
  arrow: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5" stroke="currentColor" stroke-width="1.9"/><path d="M15 5.5A2.5 2.5 0 0 0 12.5 3h-7A2.5 2.5 0 0 0 3 5.5v7A2.5 2.5 0 0 0 5.5 15" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`
};

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

export function csrfField(csrf) {
  return `<input type="hidden" name="_csrf" value="${esc(csrf)}">`;
}

export function formatTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const local = new Date(date.getTime() + 8 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())} ${pad(
    local.getUTCHours()
  )}:${pad(local.getUTCMinutes())}`;
}

export function avatar(name, size = '') {
  const chars = Array.from(String(name || '?').trim());
  const first = chars[0] || '?';
  let hash = 0;
  for (const ch of chars) hash = (hash * 31 + ch.codePointAt(0)) % 9973;
  return `<span class="avatar av-${hash % 6}${size ? ` avatar-${size}` : ''}" aria-hidden="true">${esc(
    first
  )}</span>`;
}

export function statusPill(status) {
  const label = C.common.status[status] || status;
  const tone = C.common.statusTone[status] || 'muted';
  return `<span class="pill pill-${tone}">${esc(label)}</span>`;
}

export function progressBar(value, max, label = '') {
  const safeMax = Math.max(1, Number(max) || 1);
  const safeValue = Math.min(safeMax, Math.max(0, Number(value) || 0));
  const aria = label || fmt(C.common.progressAria, { value: safeValue, max: safeMax });
  return `<progress class="meter" value="${safeValue}" max="${safeMax}" aria-label="${esc(
    aria
  )}">${safeValue}/${safeMax}</progress>`;
}

export function statCard({ label, value, hint = '', tone = '' }) {
  return `<div class="stat-card${tone ? ` stat-${tone}` : ''}">
    <span class="stat-label">${esc(label)}</span>
    <strong class="stat-value">${esc(value)}</strong>
    ${hint ? `<span class="stat-hint">${esc(hint)}</span>` : ''}
  </div>`;
}

export function emptyState({ icon = '✦', title, text = '', action = '' }) {
  return `<div class="empty">
    <span class="empty-icon" aria-hidden="true">${icon}</span>
    <h3>${esc(title)}</h3>
    ${text ? `<p>${esc(text)}</p>` : ''}
    ${action ? `<div class="empty-action">${action}</div>` : ''}
  </div>`;
}

export function pageHead({ eyebrow = '', title, subtitle = '', actions = '' }) {
  return `<section class="page-head">
    <div class="page-head-copy">
      ${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}
      <h1>${esc(title)}</h1>
      ${subtitle ? `<p class="lead-sm">${subtitle}</p>` : ''}
    </div>
    ${actions ? `<div class="page-head-actions">${actions}</div>` : ''}
  </section>`;
}

function navFor(account) {
  if (account?.role === 'streamer') {
    return [
      ['home', '/', C.nav.home],
      ['overview', '/streamer', C.nav.overview],
      ['services', '/streamer/services', C.nav.services],
      ['grants', '/streamer/grants', C.nav.grants],
      ['viewers', '/streamer/viewers', C.nav.viewers],
      ['reviews', '/streamer/reviews', C.nav.reviews],
      ['settings', '/streamer/settings', C.nav.settings]
    ];
  }
  if (account?.role === 'user') {
    return [
      ['home', '/', C.nav.home],
      ['me', '/me', C.nav.me],
      ['requests', '/me/requests', C.nav.requests],
      ['settings', '/me/settings', C.nav.accountSettings],
      ['guide', '/guide', C.nav.guide]
    ];
  }
  return [
    ['home', '/', C.nav.home],
    ['guide', '/guide', C.nav.guide]
  ];
}

function toasts(flashes = []) {
  if (!flashes.length) return '';
  return `<div class="toasts" id="toasts" aria-live="polite">${flashes
    .map(
      (f) => `<div class="toast toast-${esc(f.type || 'info')}" data-toast role="status">
        <span class="toast-dot" aria-hidden="true"></span>
        <span class="toast-text">${esc(f.message)}</span>
        <button class="toast-close" type="button" data-toast-close aria-label="${esc(
          C.common.toastClose
        )}">${ICONS.close}</button>
      </div>`
    )
    .join('')}</div>`;
}

function header({ account, streamer, active, csrf }) {
  const items = navFor(account);
  const home = account?.role === 'streamer' ? '/streamer' : account?.role === 'user' ? '/me' : '/';
  const roleLabel = account?.role === 'streamer' ? C.common.roleStreamer : C.common.roleUser;
  const identity =
    account?.role === 'streamer'
      ? fmt(C.common.roomNo, { roomId: streamer?.roomId || C.common.dash })
      : account?.uid
        ? fmt(C.common.uid, { uid: account.uid })
        : '';

  const right = account
    ? `<a class="account-chip" href="${home}">
         ${avatar(account.displayName, 'sm')}
         <span class="account-meta">
           <strong>${esc(account.displayName)}</strong>
           <span>${roleLabel}${identity ? ` · ${esc(identity)}` : ''}</span>
         </span>
       </a>
       <form class="logout-form" method="post" action="/logout">
         ${csrfField(csrf)}
         <button class="btn btn-ghost btn-sm" type="submit">${esc(C.common.logout)}</button>
       </form>`
    : `<a class="btn btn-ghost btn-sm" href="/login">${esc(C.common.login)}</a>
       <a class="btn btn-primary btn-sm" href="/register">${esc(C.common.register)}</a>`;

  return `<header class="site-header">
    <div class="wrap header-inner">
      <a class="brand" href="/" aria-label="${esc(C.brand.homeAria)}">
        <span class="brand-mark">${ICONS.link}</span>
        <span class="brand-text"><strong>${esc(C.brand.name)}</strong><small>${esc(C.brand.tagline)}</small></span>
      </a>
      <nav class="site-nav" id="siteNav" aria-label="${esc(C.common.navLabel)}">
        ${items
          .map(
            ([key, href, label]) =>
              `<a class="nav-link${active === key ? ' is-active' : ''}" href="${href}"${
                active === key ? ' aria-current="page"' : ''
              }>${esc(label)}</a>`
          )
          .join('')}
      </nav>
      <div class="header-right">
        ${right}
        <button class="nav-toggle" type="button" data-nav-toggle aria-controls="siteNav" aria-expanded="false" aria-label="${esc(C.common.navToggle)}">
          ${ICONS.menu}
        </button>
      </div>
    </div>
  </header>`;
}

function footer(account) {
  return `<footer class="site-footer">
    <div class="wrap footer-inner">
      <div class="footer-brand">
        <a class="brand brand-sm" href="/">
          <span class="brand-mark">${ICONS.link}</span>
          <span class="brand-text"><strong>${esc(C.brand.name)}</strong></span>
        </a>
        <p>${esc(C.meta.description)}</p>
      </div>
      <nav class="footer-nav" aria-label="${esc(C.common.footerNav)}">
        <a href="/">${esc(C.nav.home)}</a>
        <a href="/guide">${esc(C.nav.guide)}</a>
        <a href="${account?.role === 'streamer' ? '/streamer' : account?.role === 'user' ? '/me' : '/login'}">${
          account ? esc(C.common.enterWorkbench) : esc(C.common.login)
        }</a>
      </nav>
      <p class="footer-note">${esc(C.meta.version)} · ${esc(C.meta.footerNote)}</p>
    </div>
  </footer>`;
}

function head(title, description) {
  return `<meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} · ${esc(C.meta.titleSuffix)}</title>
  <meta name="description" content="${esc(description || C.meta.description)}">
  <meta name="theme-color" content="${esc(C.meta.themeColor)}">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/assets/styles.css">`;
}

export function layout({ title, account = null, streamer = null, active = '', body = '', flashes = [], csrf = '' }) {
  return `<!doctype html>
<html lang="${esc(C.meta.locale)}">
<head>
  ${head(title)}
</head>
<body>
  ${header({ account, streamer, active, csrf })}
  <main class="site-main">${body}</main>
  ${footer(account)}
  ${notificationModal(account)}
  ${toasts(flashes)}
  <script src="/assets/app.js" defer></script>
</body>
</html>`;
}

function notificationModal(account) {
  const notes = account && Array.isArray(account.notifications) ? account.notifications : [];
  if (!notes.length) return '';
  return `<div class="notice-modal" role="dialog" aria-modal="true" aria-labelledby="noticeModalTitle" data-notice-modal>
  <div class="notice-modal-card">
    <div class="notice-modal-head">
      <div>
        <p class="eyebrow">${esc(C.notifications.title)}</p>
        <h2 id="noticeModalTitle">${esc(C.notifications.count.replace('{n}', String(notes.length)))}</h2>
      </div>
      <button class="icon-btn notice-modal-close" type="button" aria-label="${esc(C.common.close)}" data-dismiss-notice>${ICONS.close}</button>
    </div>
    <div class="notice-modal-list">
      ${notes
        .map(
          (note) => `<section class="notice-modal-item">
        <h3>${esc(C.notifications.serviceRemovedTitle)}</h3>
        <p>${esc(
          fmt(C.notifications.serviceRemovedBody, {
            name: note.service_name,
            remaining: note.remaining
          })
        )}</p>
        <small>${esc(formatTime(note.created_at))}</small>
      </section>`
        )
        .join('')}
    </div>
    <button class="btn btn-primary btn-block" type="button" data-dismiss-notice>${esc(C.notifications.dismiss)}</button>
  </div>
</div>`;
}

export function authLayout({ title, body = '', flashes = [], asideTitle, asideText, points = [] }) {
  return `<!doctype html>
<html lang="${esc(C.meta.locale)}">
<head>
  ${head(title)}
</head>
<body class="auth-body">
  <div class="auth-shell">
    <aside class="auth-aside">
      <a class="brand brand-light" href="/">
        <span class="brand-mark">${ICONS.link}</span>
        <span class="brand-text"><strong>${esc(C.brand.name)}</strong><small>${esc(C.brand.shortTagline)}</small></span>
      </a>
      <div class="auth-aside-copy">
        <p class="eyebrow eyebrow-light">${esc(C.login.eyebrow)}</p>
        <h2>${esc(asideTitle || C.login.asideTitle)}</h2>
        <p>${esc(asideText || C.login.asideText)}</p>
      </div>
      <ul class="auth-points">
        ${(points.length ? points : C.login.points)
          .map((p) => `<li><span class="tick">${ICONS.check}</span>${esc(p)}</li>`)
          .join('')}
      </ul>
      <p class="auth-aside-foot">${esc(C.meta.version)} · ${esc(C.meta.footerNote)}</p>
    </aside>
    <main class="auth-main">
      <a class="back-link" href="/">← ${esc(C.common.backHome)}</a>
      <div class="auth-card">${body}</div>
      <p class="auth-foot">${esc(C.brand.name)} · ${esc(C.meta.version)}</p>
    </main>
  </div>
  ${toasts(flashes)}
  <script src="/assets/app.js" defer></script>
</body>
</html>`;
}

export function notice(text, tone = 'info') {
  return `<div class="notice notice-${tone}"><span aria-hidden="true">${
    tone === 'warn' ? '!' : 'i'
  }</span><p>${esc(text)}</p></div>`;
}

export { ICONS, CONTENT };
