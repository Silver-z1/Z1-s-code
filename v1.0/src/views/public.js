import { CONTENT, fmt } from '../content.js';
import { esc, layout, avatar, emptyState, ICONS } from './ui.js';

const C = CONTENT;

function serviceCard({ service, card, account, isOwner, index, roomId }) {
  const c = C.home;
  const availability = card
    ? `<div class="mine-availability">
         <span>${esc(c.serviceMine)}</span>
         <strong>${card.available}</strong>
         <span>${esc(C.common.unitTimes)}</span>
         ${card.held > 0 ? `<span class="pill pill-warn">${esc(fmt(c.auditing, { n: card.held }))}</span>` : ''}
         ${
           card.available > 0 && service.active
             ? `<a class="btn btn-primary btn-sm" href="/me#svc-${esc(service.id)}">${esc(c.goRedeem)}</a>`
             : ''
         }
       </div>`
    : `<div class="mine-availability mine-availability-empty">
         <span>${esc(account?.role === 'user' ? c.serviceNotGranted : c.serviceLoginToSee)}</span>
       </div>`;

  return `<article class="service-card${service.active ? '' : ' is-off'}">
    <div class="service-top">
      <div>
        <h3>${esc(service.name)}</h3>
        <span class="mono muted small">#${esc(roomId || '')}</span>
      </div>
      ${
        service.active
          ? `<span class="pill pill-ok">${esc(c.serviceOn)}</span>`
          : `<span class="pill pill-muted">${esc(c.serviceOff)}</span>`
      }
    </div>
    <p class="service-desc">${esc(service.description || c.serviceDescEmpty)}</p>
    <div class="service-meta">
      ${
        service.priceNote
          ? `<span class="price">${esc(service.priceNote)}</span>`
          : `<span class="muted small">${esc(c.servicePriceFallback)}</span>`
      }
      <span class="muted small">${esc(fmt(c.serviceStats, { users: service.userCount, granted: service.grantedTotal }))}</span>
    </div>
    ${
      isOwner
        ? `<div class="owner-hint">${esc(fmt(c.ownerHint, { n: index + 1, link: '{link}' })).replace(
            '{link}',
            '<a href="/streamer/services">' + esc(C.nav.services) + '</a>'
          )}</div>`
        : availability
    }
  </article>`;
}

export function homePage({ account, streamer, csrf, flashes, services = [], cardByService = new Map(), stats = {}, hasStreamer = true }) {
  const c = C.home;
  const isOwner = Boolean(account?.role === 'streamer');
  const primaryHref = isOwner ? '/streamer' : account ? '/me' : '/login';
  const primaryText = isOwner ? c.primaryStreamer : account ? c.primaryUser : c.primaryGuest;

  const setup = !hasStreamer
    ? `<section class="hero">
        <div class="wrap hero-grid">
          <div class="hero-copy">
            <span class="badge"><span class="badge-dot"></span>${esc(c.badge)}</span>
            <h1>${esc(c.noStreamerTitle)}</h1>
            <p class="lead">${esc(c.noStreamerText)}</p>
            <div class="hero-actions">
              <a class="btn btn-primary btn-lg" href="/login">${esc(c.noStreamerAction)}</a>
              <a class="btn btn-ghost btn-lg" href="/guide">${esc(c.secondary)}</a>
            </div>
          </div>
        </div>
      </section>`
    : '';

  const streamerName = streamer?.roomName || streamer?.displayName || c.mock.roomName;
  const serviceCount = services.length;
  const firstService = services.find((s) => s.active) || services[0];

  const hero = hasStreamer
    ? `<section class="hero">
        <div class="wrap hero-grid">
          <div class="hero-copy">
            <span class="badge"><span class="badge-dot"></span>${esc(c.badge)}</span>
            <h1>${esc(c.titleA)}<br><em>${esc(c.titleB)}</em></h1>
            <p class="lead">${esc(c.lead)}</p>
            <div class="hero-actions">
              <a class="btn btn-primary btn-lg" href="${primaryHref}">${esc(primaryText)}</a>
              <a class="btn btn-ghost btn-lg" href="/guide">${esc(c.secondary)}</a>
            </div>
            <ul class="hero-points">
              ${c.points.map((p) => `<li><span class="tick">${ICONS.check}</span>${esc(p)}</li>`).join('')}
            </ul>
          </div>
          <div class="hero-visual" aria-hidden="true">
            <div class="mock-window">
              <div class="mock-bar"><span></span><span></span><span></span><em>${esc(c.mock.windowHost)}</em></div>
              <div class="mock-card">
                <div class="mock-top">
                  ${avatar(streamerName, 'sm')}
                  <div><strong>${esc(streamerName)}</strong><span class="mono">${esc(
                    fmt(C.common.roomLabel, { roomId: streamer?.roomId || C.common.dash })
                  )}</span></div>
                  <span class="pill pill-ok">${esc(c.mock.status)}</span>
                </div>
                <h3>${esc(firstService?.name || c.mock.service)}</h3>
                <div class="mock-balance"><strong>${esc(
                  account?.role === 'user' ? stats.availableTotal : serviceCount
                )}</strong><span>${esc(
                  account?.role === 'user' ? c.mock.balanceHint : fmt(c.mock.serviceCountHint, { n: serviceCount })
                )}</span></div>
                <div class="mock-rows">
                  <div><span>${esc(c.mock.rows[0][0])}</span><strong>${esc(streamerName)}</strong></div>
                  <div><span>${esc(c.mock.rows[1][0])}</span><strong class="mono">${esc(
                    fmt(C.common.roomNo, { roomId: streamer?.roomId || C.common.dash })
                  )}</strong></div>
                </div>
                <div class="mock-actions">
                  <span class="btn btn-primary btn-sm">${esc(c.mock.actions[0])}</span>
                  <span class="btn btn-ghost btn-sm">${esc(c.mock.actions[1])}</span>
                </div>
              </div>
            </div>
            <div class="float-chip float-a"><span class="tick">${ICONS.check}</span>${esc(c.mock.floatA)}</div>
            <div class="float-chip float-b">${esc(c.mock.floatB)}</div>
          </div>
        </div>
      </section>`
    : '';

  const statsStrip = hasStreamer
    ? `<section class="stats-strip">
        <div class="wrap stats-strip-inner">
          ${c.stats
            .map(
              ([key, label]) =>
                `<div class="strip-stat"><strong>${esc(stats[key] ?? 0)}</strong><span>${esc(label)}</span></div>`
            )
            .join('')}
        </div>
      </section>`
    : '';

  const serviceCards = services
    .map((service, index) =>
      serviceCard({
        service,
        card: cardByService.get(service.id),
        account,
        isOwner,
        index,
        roomId: streamer?.roomId
      })
    )
    .join('');

  const servicesSection = hasStreamer
    ? `<section class="section" id="services">
        <div class="wrap">
          <header class="section-head">
            <div>
              <p class="eyebrow">${esc(c.servicesEyebrow)}</p>
              <h2>${esc(c.servicesTitle)}</h2>
              <p class="lead-sm">${esc(c.servicesLead)}</p>
            </div>
            ${
              isOwner
                ? `<a class="link-more" href="/streamer/services">${esc(C.nav.services)} ${ICONS.arrow}</a>`
                : ''
            }
          </header>
          ${
            serviceCards
              ? `<div class="service-grid">${serviceCards}</div>`
              : emptyState({
                  icon: '🛠',
                  title: c.noServicesTitle,
                  text: c.noServicesText,
                  action: isOwner
                    ? `<a class="btn btn-primary" href="/streamer/services">${esc(c.noServicesOwnerAction)}</a>`
                    : ''
                })
          }
          <div class="notice notice-info">
            <span aria-hidden="true">i</span>
            <p>${esc(c.notice)}</p>
          </div>
        </div>
      </section>`
    : '';

  const steps = `<section class="section section-alt">
    <div class="wrap">
      <header class="section-head">
        <div>
          <p class="eyebrow">${esc(c.stepsEyebrow)}</p>
          <h2>${esc(c.stepsTitle)}</h2>
        </div>
      </header>
      <div class="steps">
        ${c.steps
          .map(
            ([title, text], i) => `<article class="step">
              <span class="step-no">0${i + 1}</span>
              <h3>${esc(title)}</h3>
              <p>${esc(text)}</p>
            </article>`
          )
          .join('')}
      </div>
    </div>
  </section>`;

  const cta = `<section class="section">
    <div class="wrap">
      <div class="cta-band">
        <div>
          <p class="eyebrow eyebrow-light">${esc(c.ctaEyebrow)}</p>
          <h2>${esc(c.ctaTitle)}</h2>
          <p>${esc(c.ctaText)}</p>
        </div>
        <div class="cta-actions">
          ${
            !hasStreamer
              ? `<a class="btn btn-light btn-lg" href="/login">${esc(c.noStreamerAction)}</a>`
              : account?.role === 'streamer'
                ? `<a class="btn btn-light btn-lg" href="/streamer">${esc(c.primaryStreamer)}</a>`
                : account
                  ? `<a class="btn btn-light btn-lg" href="/me">${esc(c.primaryUser)}</a>`
                  : `<a class="btn btn-light btn-lg" href="/register">${esc(c.ctaPrimary)}</a>`
          }
          <a class="btn btn-outline-light btn-lg" href="/guide">${esc(c.ctaSecondary)}</a>
        </div>
      </div>
    </div>
  </section>`;

  const body = `${setup}${hero}${statsStrip}${servicesSection}${steps}${cta}`;

  return layout({ title: C.nav.home, account, streamer, active: 'home', body, flashes, csrf });
}

export function guidePage({ account, streamer, csrf, flashes }) {
  const c = C.guide;
  const setupPanel = streamer
    ? `<p>${esc(c.setup.ready)}</p>`
    : `<p>${esc(c.setup.pending)}</p>
       <p><a class="btn btn-primary" href="/login">${esc(c.setup.action)}</a></p>`;

  const body = `
  <div class="wrap page guide-page">
    <section class="page-head">
      <div class="page-head-copy">
        <p class="eyebrow">${esc(c.eyebrow)}</p>
        <h1>${esc(c.title)}</h1>
        <p class="lead-sm">${esc(c.lead)}</p>
      </div>
    </section>

    <div class="guide-grid">
      <section class="panel">
        <div class="panel-head">
          <span class="panel-icon">👤</span>
          <div><h2>${esc(c.user.title)}</h2><p>${esc(c.user.subtitle)}</p></div>
        </div>
        <ol class="guide-steps">
          ${c.user.steps
            .map(([title, text]) => `<li><strong>${esc(title)}</strong><span>${esc(text)}</span></li>`)
            .join('')}
        </ol>
      </section>

      <section class="panel">
        <div class="panel-head">
          <span class="panel-icon">🎙</span>
          <div><h2>${esc(c.streamer.title)}</h2><p>${esc(c.streamer.subtitle)}</p></div>
        </div>
        <ol class="guide-steps">
          ${c.streamer.steps
            .map(([title, text]) => `<li><strong>${esc(title)}</strong><span>${esc(text)}</span></li>`)
            .join('')}
        </ol>
      </section>
    </div>

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">🚀</span>
        <div><h2>${esc(c.setup.title)}</h2></div>
      </div>
      <div class="panel-foot">${setupPanel}</div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">🔐</span>
        <div><h2>${esc(c.security.title)}</h2><p>${esc(c.security.subtitle)}</p></div>
      </div>
      <ul class="plain-list">
        ${c.security.items.map((item) => `<li>${esc(item)}</li>`).join('')}
      </ul>
    </section>

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">❓</span>
        <div><h2>${esc(c.faq.title)}</h2><p>${esc(c.faq.subtitle)}</p></div>
      </div>
      <div class="faq">
        ${c.faq.items
          .map(
            ([q, a]) => `<details>
              <summary>${esc(q)}</summary>
              <p>${esc(a)}</p>
            </details>`
          )
          .join('')}
      </div>
    </section>
  </div>`;

  return layout({ title: C.nav.guide, account, streamer, active: 'guide', body, flashes, csrf });
}

export function errorPage({ status, message, account = null, csrf = '', streamer = null }) {
  const c = C.errors;
  const title = c.statusTitles[status] || c.fallbackTitle;
  const body = `
  <div class="wrap error-page">
    <p class="error-code">${esc(status)}</p>
    <h1>${esc(title)}</h1>
    <p class="lead-sm">${esc(message || c.fallbackMessage)}</p>
    <div class="error-actions">
      <a class="btn btn-primary" href="/">${esc(C.common.backHome)}</a>
      <a class="btn btn-ghost" href="/guide">${esc(C.common.viewGuide)}</a>
    </div>
  </div>`;

  return layout({
    title,
    account,
    streamer,
    active: '',
    body,
    flashes: [],
    csrf
  });
}
