import { CONTENT, fmt } from '../content.js';
import {
  esc,
  layout,
  csrfField,
  formatTime,
  statusPill,
  statCard,
  emptyState,
  pageHead,
  progressBar,
  notice,
  ICONS
} from './ui.js';

const C = CONTENT;
const S = C.streamer;

function ledgerLabel(type) {
  if (type === 'grant') return C.streamer.ledger.grant;
  if (type === 'refund') return C.streamer.ledger.refund;
  return C.streamer.ledger.redeem;
}

function ledgerIcon(type) {
  return type === 'grant' ? '＋' : '−';
}

function countdown(until, template) {
  const left = Math.max(0, Math.ceil((Date.parse(until) - Date.now()) / 1000));
  return `<span class="countdown" data-countdown-until="${esc(until)}" data-countdown-template="${esc(
    template
  )}" data-countdown-reload="1">${esc(fmt(template, { n: left }))}</span>`;
}

function quickReviewForms(request, csrf) {
  return `<div class="review-actions">
    <form method="post" action="/streamer/reviews/${esc(request.id)}/approve">
      ${csrfField(csrf)}
      <button class="btn btn-primary btn-sm" type="submit">${esc(S.reviews.approveShort)}</button>
    </form>
    <form method="post" action="/streamer/reviews/${esc(request.id)}/reject">
      ${csrfField(csrf)}
      <button class="btn btn-ghost btn-sm" type="submit">${esc(S.reviews.rejectShort)}</button>
    </form>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* 主播后台总览                                                         */
/* ------------------------------------------------------------------ */

export function streamerOverviewPage({ account, streamer, csrf, flashes, stats, pending, ledger, services }) {
  const c = S.overview;

  const pendingHtml = pending
    .map(
      (r) => `<div class="review-row">
        <div class="review-row-main">
          <div class="review-row-title">
            <span class="mono">${esc(r.code)}</span>
            ${statusPill(r.status)}
          </div>
          <p><strong>${esc(r.user.displayName)}</strong> <span class="mono muted">${esc(
            fmt(C.common.uid, { uid: r.user.uid })
          )}</span> ${esc(fmt(c.apply, { service: r.service.name, amount: r.amount }))}</p>
          <p class="muted small">${formatTime(r.createdAt)}${
            r.userNote ? ` · ${esc(fmt(c.userNote, { note: r.userNote }))}` : ''
          }</p>
        </div>
        ${quickReviewForms(r, csrf)}
      </div>`
    )
    .join('');

  const ledgerHtml = ledger
    .map(
      (l) => `<li class="ledger-row">
        <span class="ledger-icon ledger-${esc(l.type)}">${ledgerIcon(l.type)}</span>
        <div class="ledger-main">
          <p><strong>${esc(l.userName)}</strong> · ${esc(l.serviceName)}</p>
          <span class="muted small">${formatTime(l.createdAt)}${l.note ? ` · ${esc(l.note)}` : ''}</span>
        </div>
        <div class="ledger-side">
          <strong class="${l.type === 'grant' ? 'text-ok' : 'text-bad'}">${ledgerIcon(l.type)}${l.amount} ${esc(
            C.common.unitTimes
          )}</strong>
          <span class="muted small">${esc(C.common.dash)} ${l.balanceAfter}</span>
        </div>
      </li>`
    )
    .join('');

  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: fmt(c.eyebrow, { roomId: streamer.roomId }),
      title: c.title,
      subtitle: esc(fmt(c.subtitle, { name: account.displayName })),
      actions: `<a class="btn btn-ghost" href="/room/${esc(streamer.roomId)}">${esc(c.viewRoom)}</a><a class="btn btn-primary" href="/streamer/services">${esc(
        c.publish
      )}</a>`
    })}

    <div class="stat-grid">
      ${statCard({
        label: c.stats.pending[0],
        value: stats.pendingCount,
        hint: fmt(c.stats.pending[1], { n: stats.pendingAmount }),
        tone: stats.pendingCount ? 'warn' : ''
      })}
      ${statCard({ label: c.stats.available[0], value: stats.availableTotal, hint: c.stats.available[1] })}
      ${statCard({ label: c.stats.today[0], value: stats.todayRedeemed, hint: c.stats.today[1], tone: 'ok' })}
      ${statCard({
        label: c.stats.redeemed[0],
        value: stats.redeemedTotal,
        hint: fmt(c.stats.redeemed[1], { services: stats.serviceCount, users: stats.userCount })
      })}
    </div>

    <div class="overview-grid">
      <section class="panel">
        <div class="panel-head">
          <span class="panel-icon">🔔</span>
          <div><h2>${esc(c.pendingTitle)}</h2><p>${esc(c.pendingText)}</p></div>
          <a class="panel-link" href="/streamer/reviews">${esc(c.pendingAll)} ${ICONS.arrow}</a>
        </div>
        ${
          pending.length
            ? `<div class="review-list">${pendingHtml}</div>`
            : emptyState({ icon: '✅', title: c.pendingEmptyTitle, text: c.pendingEmptyText })
        }
      </section>

      <section class="panel">
        <div class="panel-head">
          <span class="panel-icon">📜</span>
          <div><h2>${esc(c.ledgerTitle)}</h2><p>${esc(c.ledgerText)}</p></div>
          <a class="panel-link" href="/streamer/grants">${esc(c.ledgerAll)} ${ICONS.arrow}</a>
        </div>
        ${
          ledger.length
            ? `<ul class="ledger-list">${ledgerHtml}</ul>`
            : emptyState({ icon: '📜', title: c.ledgerEmptyTitle, text: c.ledgerEmptyText })
        }
      </section>
    </div>

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">🛠</span>
        <div><h2>${esc(c.servicesTitle)}</h2><p>${esc(fmt(c.servicesText, { n: services.length }))}</p></div>
        <a class="panel-link" href="/streamer/services">${esc(c.servicesAll)} ${ICONS.arrow}</a>
      </div>
      ${
        services.length
          ? `<div class="mini-svc-grid">
              ${services
                .map(
                  (s) => `<a class="mini-svc" href="/streamer/services">
                    <div class="mini-svc-top"><strong>${esc(s.name)}</strong>${
                      s.active
                        ? `<span class="pill pill-ok">${esc(S.services.on)}</span>`
                        : `<span class="pill pill-muted">${esc(S.services.off)}</span>`
                    }</div>
                    <span class="muted small">${esc(
                      fmt(S.services.stats, { users: s.userCount, granted: s.grantedTotal })
                    )} · ${esc(fmt(S.services.balance, { available: s.availableTotal, held: s.heldTotal }))}</span>
                  </a>`
                )
                .join('')}
            </div>`
          : emptyState({
              icon: '🛠',
              title: c.servicesEmptyTitle,
              text: c.servicesEmptyText,
              action: `<a class="btn btn-primary" href="/streamer/services">${esc(c.servicesEmptyAction)}</a>`
            })
      }
    </section>
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'overview', body, flashes, csrf });
}

/* ------------------------------------------------------------------ */
/* 服务管理                                                            */
/* ------------------------------------------------------------------ */

export function streamerServicesPage({ account, streamer, csrf, flashes, services, settings }) {
  const c = S.services;
  const required = `<em>${esc(C.register.required)}</em>`;

  const serviceHtml = services
    .map((s) => {
      const removeAt =
        !s.active && s.offlineAt
          ? new Date(Date.parse(s.offlineAt) + settings.serviceRemoveSeconds * 1000).toISOString()
          : null;
      return `<article class="svc-row${s.active ? '' : ' is-off'}">
        <div class="svc-row-main">
          <div class="svc-row-title">
            <h3>${esc(s.name)}</h3>
            ${s.active ? `<span class="pill pill-ok">${esc(c.on)}</span>` : `<span class="pill pill-muted">${esc(c.off)}</span>`}
          </div>
          <p class="svc-desc">${esc(s.description || c.descEmpty)}</p>
          <div class="svc-meta">
            ${
              s.priceNote
                ? `<span class="price">${esc(s.priceNote)}</span>`
                : `<span class="muted small">${esc(c.priceEmpty)}</span>`
            }
            <span class="muted small">${esc(fmt(c.stats, { users: s.userCount, granted: s.grantedTotal }))}</span>
            <span class="muted small">${esc(fmt(c.balance, { available: s.availableTotal, held: s.heldTotal }))}</span>
            ${removeAt ? `<span class="muted small">${countdown(removeAt, c.autoRemoveNow)}</span>` : ''}
          </div>
        </div>
        <div class="svc-row-actions">
          <a class="btn btn-ghost btn-sm" href="/streamer/grants">${esc(c.grant)}</a>
          <form method="post" action="/streamer/services/${esc(s.id)}/toggle">
            ${csrfField(csrf)}
            <button class="btn btn-ghost btn-sm" type="submit">${esc(s.active ? c.unpublish : c.republish)}</button>
          </form>
          ${
            removeAt
              ? `<a class="btn btn-ghost btn-sm" href="/streamer/services/${esc(s.id)}/remove">${esc(c.removeNow)}</a>`
              : ''
          }
        </div>
        <details class="edit-box">
          <summary>${esc(c.edit)}</summary>
          <form class="form form-compact" method="post" action="/streamer/services/${esc(s.id)}/update">
            ${csrfField(csrf)}
            <div class="field-row">
              <label class="field">
                <span class="field-label">${esc(c.nameLabel)}</span>
                <input name="name" value="${esc(s.name)}" maxlength="40" required>
              </label>
              <label class="field">
                <span class="field-label">${esc(c.priceLabel)}</span>
                <input name="priceNote" value="${esc(s.priceNote)}" maxlength="60" placeholder="${esc(c.pricePlaceholder)}">
              </label>
            </div>
            <label class="field">
              <span class="field-label">${esc(c.descLabel)}</span>
              <textarea name="description" rows="3" maxlength="500">${esc(s.description)}</textarea>
            </label>
            <button class="btn btn-primary" type="submit">${esc(c.save)}</button>
          </form>
        </details>
      </article>`;
    })
    .join('');

  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: fmt(c.eyebrow, { roomId: streamer.roomId }),
      title: c.title,
      subtitle: esc(c.subtitle),
      actions: `<a class="btn btn-ghost" href="/">${esc(c.viewRoom)}</a><a class="btn btn-ghost" href="/streamer/grants">${esc(
        c.grants
      )}</a>`
    })}

    <details class="panel create-panel"${services.length ? '' : ' open'}>
      <summary class="create-summary"><span class="panel-icon">＋</span><span><strong>${esc(
        c.createTitle
      )}</strong><small>${esc(c.createHint)}</small></span></summary>
      <form class="form" method="post" action="/streamer/services">
        ${csrfField(csrf)}
        <div class="field-row">
          <label class="field">
            <span class="field-label">${esc(c.nameLabel)} ${required}</span>
            <input name="name" maxlength="40" required placeholder="${esc(c.namePlaceholder)}">
          </label>
          <label class="field">
            <span class="field-label">${esc(c.priceLabel)}</span>
            <input name="priceNote" maxlength="60" placeholder="${esc(c.pricePlaceholder)}">
          </label>
        </div>
        <label class="field">
          <span class="field-label">${esc(c.descLabel)}</span>
          <textarea name="description" rows="4" maxlength="500" placeholder="${esc(c.descPlaceholder)}"></textarea>
        </label>
        <button class="btn btn-primary" type="submit">${esc(c.publish)}</button>
      </form>
    </details>

    ${
      services.length
        ? `<div class="svc-list">${serviceHtml}</div>`
        : emptyState({ icon: '🛠', title: c.emptyTitle, text: c.emptyText })
    }
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'services', body, flashes, csrf });
}

export function streamerServiceRemovePage({ account, streamer, csrf, flashes, service }) {
  const c = S.services;
  const body = `
  <div class="wrap page narrow-page">
    ${pageHead({
      eyebrow: fmt(c.eyebrow, { roomId: streamer.roomId }),
      title: c.removeTitle,
      subtitle: esc(fmt(c.removeLead, { name: service.name }))
    })}
    <section class="panel">
      <div class="notice notice-warn">
        <span aria-hidden="true">!</span>
        <p>${esc(c.removeText)}</p>
      </div>
      <dl class="info-list">
        <div><dt>${esc(c.nameLabel)}</dt><dd>${esc(service.name)}</dd></div>
        <div><dt>${esc(c.removeStats)}</dt><dd>${esc(
          fmt(c.stats, { users: service.userCount, granted: service.grantedTotal })
        )}</dd></div>
      </dl>
      <div class="confirm-actions">
        <form method="post" action="/streamer/services/${esc(service.id)}/remove">
          ${csrfField(csrf)}
          <button class="btn btn-danger" type="submit">${esc(c.removeConfirm)}</button>
        </form>
        <a class="btn btn-ghost" href="/streamer/services">${esc(c.removeCancel)}</a>
      </div>
    </section>
  </div>`;
  return layout({ title: c.removeTitle, account, streamer, active: 'services', body, flashes, csrf });
}

/* ------------------------------------------------------------------ */
/* 次数发放                                                            */
/* ------------------------------------------------------------------ */

export function streamerGrantsPage({ account, streamer, csrf, flashes, services, cards, ledger, grants }) {
  const c = S.grants;
  const activeServices = services.filter((s) => s.active);
  const options = (activeServices.length ? activeServices : services)
    .map(
      (s) => `<option value="${esc(s.id)}">${esc(s.name)}${s.active ? '' : `（${esc(c.offSuffix)}）`}</option>`
    )
    .join('');

  const grantForm = services.length
    ? `<form class="form" method="post" action="/streamer/grants">
        ${csrfField(csrf)}
        <div class="field-row">
          <label class="field">
            <span class="field-label">${esc(c.targetLabel)} <em>${esc(C.register.required)}</em></span>
            <input name="target" maxlength="40" required placeholder="${esc(c.targetPlaceholder)}">
            <span class="field-hint">${esc(c.targetHint)}</span>
          </label>
          <label class="field">
            <span class="field-label">${esc(c.serviceLabel)} <em>${esc(C.register.required)}</em></span>
            <select name="serviceId" required>${options}</select>
          </label>
        </div>
        <div class="field-row">
          <label class="field">
            <span class="field-label">${esc(c.amountLabel)} <em>${esc(C.register.required)}</em></span>
            <input type="number" name="amount" value="1" min="1" max="999" step="1" required>
          </label>
          <label class="field">
            <span class="field-label">${esc(c.noteLabel)}</span>
            <input name="note" maxlength="120" placeholder="${esc(c.notePlaceholder)}">
          </label>
        </div>
        <button class="btn btn-primary" type="submit">${esc(c.submit)}</button>
      </form>`
    : emptyState({
        icon: '🛠',
        title: c.noServiceTitle,
        text: c.noServiceText,
        action: `<a class="btn btn-primary" href="/streamer/services">${esc(c.noServiceAction)}</a>`
      });

  const cardRows = cards
    .map(
      (cc) => `<tr>
        <td>${esc(cc.user.displayName)}<span class="cell-sub">@${esc(cc.user.username)} · ${esc(
          fmt(C.common.uid, { uid: cc.user.uid })
        )}</span></td>
        <td>${esc(cc.service.name)}</td>
        <td class="num"><strong>${cc.available}</strong></td>
        <td class="num">${cc.held}</td>
        <td class="num">${cc.granted}</td>
        <td class="muted small">${formatTime(cc.updatedAt)}</td>
      </tr>`
    )
    .join('');

  const ledgerRows = ledger
    .map(
      (l) => `<tr>
        <td><span class="pill ${l.type === 'grant' ? 'pill-soft' : 'pill-blue'}">${esc(ledgerLabel(l.type))}</span></td>
        <td>${esc(l.userName)}<span class="cell-sub">${esc(fmt(C.common.uid, { uid: l.userUid }))}</span></td>
        <td>${esc(l.serviceName)}</td>
        <td class="num ${l.type === 'grant' ? 'text-ok' : 'text-bad'}">${l.type === 'grant' ? '＋' : '−'}${l.amount}</td>
        <td class="num">${l.balanceAfter}</td>
        <td class="muted small">${formatTime(l.createdAt)}${l.note ? `<span class="cell-sub">${esc(l.note)}</span>` : ''}</td>
      </tr>`
    )
    .join('');

  const frozenRows = grants
    .map((g) => {
      const pending = g.status === 'pending';
      const statusText =
        g.status === 'released' ? c.releasedStatus : g.status === 'reclaimed' ? c.reclaimedStatus : c.frozenStatus;
      const pillClass =
        g.status === 'released' ? 'pill-ok' : g.status === 'reclaimed' ? 'pill-muted' : 'pill-warn';
      return `<div class="frozen-row">
        <div class="frozen-main">
          <div class="frozen-title">
            <strong>${esc(g.user.displayName)}</strong>
            <span class="mono muted">${esc(fmt(C.common.uid, { uid: g.user.uid }))}</span>
            <span class="pill ${pillClass}">${esc(statusText)}</span>
          </div>
          <p>${esc(g.serviceName)} · ${g.amount} ${esc(C.common.unitTimes)}${
            g.note ? ` · ${esc(g.note)}` : ''
          }</p>
          <span class="muted small">${formatTime(g.createdAt)}${
            pending ? ` · ${countdown(g.releaseAt, c.autoRelease)}` : ''
          }</span>
        </div>
        ${
          pending
            ? `<div class="frozen-actions">
                <form method="post" action="/streamer/grants/${esc(g.id)}/release">
                  ${csrfField(csrf)}
                  <button class="btn btn-primary btn-sm" type="submit">${esc(c.release)}</button>
                </form>
                <form method="post" action="/streamer/grants/${esc(g.id)}/reclaim">
                  ${csrfField(csrf)}
                  <button class="btn btn-ghost btn-sm" type="submit">${esc(c.reclaim)}</button>
                </form>
              </div>`
            : ''
        }
      </div>`;
    })
    .join('');

  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: fmt(c.eyebrow, { roomId: streamer.roomId }),
      title: c.title,
      subtitle: esc(c.subtitle),
      actions: `<a class="btn btn-ghost" href="/streamer/services">${esc(c.services)}</a><a class="btn btn-ghost" href="/streamer/reviews">${esc(
        c.reviews
      )}</a>`
    })}

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">🎁</span>
        <div><h2>${esc(c.formTitle)}</h2><p>${esc(c.formText)}</p></div>
      </div>
      ${grantForm}
      <div class="notice notice-info">
        <span aria-hidden="true">i</span>
        <p>${esc(c.notice)}</p>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">⏳</span>
        <div><h2>${esc(c.frozenTitle)}</h2><p>${esc(c.frozenText)}</p></div>
      </div>
      <div class="notice notice-warn">
        <span aria-hidden="true">!</span>
        <p>${esc(c.frozenNote)}</p>
      </div>
      ${
        grants.length
          ? `<div class="frozen-list">${frozenRows}</div>`
          : emptyState({ icon: '⏳', title: c.frozenEmptyTitle, text: c.frozenEmptyText })
      }
    </section>

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">🎫</span>
        <div><h2>${esc(c.cardsTitle)}</h2><p>${esc(fmt(c.cardsText, { n: cards.length }))}</p></div>
      </div>
      ${
        cards.length
          ? `<div class="table-wrap"><table>
              <thead><tr>${c.cardsHeaders
                .map((h, i) => `<th class="${i >= 2 && i <= 4 ? 'num' : ''}">${esc(h)}</th>`)
                .join('')}</tr></thead>
              <tbody>${cardRows}</tbody>
            </table></div>`
          : emptyState({ icon: '🎫', title: c.cardsEmptyTitle, text: c.cardsEmptyText })
      }
    </section>

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">📜</span>
        <div><h2>${esc(c.ledgerTitle)}</h2><p>${esc(c.ledgerText)}</p></div>
      </div>
      ${
        ledger.length
          ? `<div class="table-wrap"><table>
              <thead><tr>${c.ledgerHeaders
                .map((h, i) => `<th class="${i >= 3 && i <= 4 ? 'num' : ''}">${esc(h)}</th>`)
                .join('')}</tr></thead>
              <tbody>${ledgerRows}</tbody>
            </table></div>`
          : emptyState({ icon: '📜', title: c.ledgerEmptyTitle, text: c.ledgerEmptyText })
      }
    </section>
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'grants', body, flashes, csrf });
}

/* ------------------------------------------------------------------ */
/* 核销审核                                                            */
/* ------------------------------------------------------------------ */

export function streamerReviewsPage({ account, streamer, csrf, flashes, status, counts, pending, history }) {
  const c = S.reviews;
  const keys = ['', 'pending', 'approved', 'rejected', 'canceled'];

  const pendingHtml = pending
    .map(
      (r) => `<article class="review-card">
        <div class="review-card-head">
          <div>
            <span class="mono review-code">${esc(r.code)}</span>
            <h3>${esc(r.service.name)}</h3>
          </div>
          <strong class="review-amount">${esc(fmt(c.amount, { n: r.amount }))}</strong>
        </div>
        <dl class="review-meta">
          <div><dt>${esc(c.applicant)}</dt><dd>${esc(r.user.displayName)} <span class="mono muted">@${esc(
            r.user.username
          )} · ${esc(fmt(C.common.uid, { uid: r.user.uid }))}</span></dd></div>
          <div><dt>${esc(c.submitted)}</dt><dd>${formatTime(r.createdAt)}</dd></div>
          <div><dt>${esc(c.note)}</dt><dd>${r.userNote ? esc(r.userNote) : `<span class="muted">${esc(c.notFilled)}</span>`}</dd></div>
          <div><dt>${esc(c.balanceHintTitle)}</dt><dd class="muted">${esc(
            fmt(c.balanceHint, { n: r.amount })
          )}</dd></div>
        </dl>
        <form class="review-form" method="post" action="/streamer/reviews/${esc(r.id)}/approve">
          ${csrfField(csrf)}
          <label class="field">
            <span class="field-label">${esc(c.reviewNoteLabel)}</span>
            <input name="note" maxlength="200" placeholder="${esc(c.reviewNotePlaceholder)}">
          </label>
          <div class="review-form-actions">
            <button class="btn btn-primary" type="submit">${esc(fmt(c.approve, { n: r.amount }))}</button>
          </div>
        </form>
        <form class="review-form review-form-reject" method="post" action="/streamer/reviews/${esc(r.id)}/reject">
          ${csrfField(csrf)}
          <label class="field">
            <span class="field-label">${esc(c.reviewNoteLabel)}</span>
            <input name="note" maxlength="200" placeholder="${esc(c.reviewNotePlaceholder)}">
          </label>
          <div class="review-form-actions">
            <button class="btn btn-danger-ghost" type="submit">${esc(c.reject)}</button>
          </div>
        </form>
      </article>`
    )
    .join('');

  const historyRows = history
    .map(
      (r) => `<tr>
        <td><span class="mono">${esc(r.code)}</span>${
          r.streamerNote ? `<span class="cell-sub">${esc(fmt(c.notePrefix, { note: r.streamerNote }))}</span>` : ''
        }</td>
        <td>${esc(r.user.displayName)}<span class="cell-sub">${esc(fmt(C.common.uid, { uid: r.user.uid }))}</span></td>
        <td>${esc(r.service.name)}</td>
        <td class="num">${r.amount}</td>
        <td>${statusPill(r.status)}</td>
        <td class="muted small">${formatTime(r.createdAt)}</td>
      </tr>`
    )
    .join('');

  const tabs = `<nav class="tabs" aria-label="${esc(C.common.filterStatus)}">
    ${C.requests.tabs
      .map((label, i) => {
        const key = keys[i];
        const count = key ? counts[key] || 0 : counts.all || 0;
        return `<a class="tab${status === key ? ' is-active' : ''}" href="/streamer/reviews${
          key ? `?status=${key}` : ''
        }"${status === key ? ' aria-current="page"' : ''}>${esc(label)}${
          count ? `<span class="tab-count">${count}</span>` : ''
        }</a>`;
      })
      .join('')}
  </nav>`;

  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: fmt(c.eyebrow, { roomId: streamer.roomId }),
      title: c.title,
      subtitle: esc(c.subtitle),
      actions: `<a class="btn btn-ghost" href="/streamer/grants">${esc(c.grants)}</a><a class="btn btn-ghost" href="/streamer">${esc(
        c.back
      )}</a>`
    })}

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">🔔</span>
        <div><h2>${esc(c.pendingTitle)} <span class="count-badge">${counts.pending || 0}</span></h2><p>${esc(
          c.pendingText
        )}</p></div>
      </div>
      ${
        pending.length
          ? `<div class="review-cards">${pendingHtml}</div>`
          : emptyState({ icon: '✅', title: c.emptyTitle, text: c.emptyText })
      }
    </section>

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">🗂</span>
        <div><h2>${esc(c.historyTitle)}</h2><p>${esc(c.historyText)}</p></div>
      </div>
      ${tabs}
      ${
        history.length
          ? `<div class="table-wrap"><table>
              <thead><tr>${c.historyHeaders
                .map((h, i) => `<th class="${i === 3 ? 'num' : ''}">${esc(h)}</th>`)
                .join('')}</tr></thead>
              <tbody>${historyRows}</tbody>
            </table></div>`
          : emptyState({ icon: '🗂', title: c.emptyFilterTitle, text: c.emptyFilterText })
      }
    </section>
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'reviews', body, flashes, csrf });
}

/* ------------------------------------------------------------------ */
/* 直播间设置                                                          */
/* ------------------------------------------------------------------ */

export function streamerSettingsPage({ account, streamer, csrf, flashes, settings }) {
  const c = S.settings;
  const securityQuestion = streamer.securityQuestion || '';
  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: fmt(c.eyebrow, { roomId: streamer.roomId }),
      title: c.title,
      subtitle: esc(c.subtitle),
      actions: `<a class="btn btn-ghost" href="/">${esc(c.viewRoom)}</a>`
    })}

    <div class="settings-grid">
      <section class="panel">
        <div class="panel-head">
          <span class="panel-icon">🎙</span>
          <div><h2>${esc(c.profileTitle)}</h2><p>${esc(c.profileText)}</p></div>
        </div>
        <form class="form" method="post" action="/streamer/settings">
          ${csrfField(csrf)}
          <label class="field">
            <span class="field-label">${esc(c.roomIdLabel)}</span>
            <input value="${esc(streamer.roomId)}" disabled>
            <span class="field-hint">${esc(c.roomIdHint)}</span>
          </label>
          <label class="field">
            <span class="field-label">${esc(c.roomNameLabel)}</span>
            <input name="roomName" value="${esc(streamer.roomName)}" maxlength="24" required>
          </label>
          <label class="field">
            <span class="field-label">${esc(c.introLabel)}</span>
            <textarea name="intro" rows="4" maxlength="200">${esc(streamer.intro)}</textarea>
          </label>
          <button class="btn btn-primary" type="submit">${esc(c.save)}</button>
        </form>
      </section>

      <aside class="panel panel-muted">
        <div class="panel-head">
          <span class="panel-icon">🪪</span>
          <div><h2>${esc(c.accountTitle)}</h2><p>${esc(c.accountText)}</p></div>
        </div>
        <dl class="info-list">
          <div><dt>${esc(c.username)}</dt><dd class="mono">${esc(account.username)}</dd></div>
          <div><dt>${esc(c.displayName)}</dt><dd>${esc(account.displayName)}</dd></div>
          <div><dt>${esc(c.role)}</dt><dd>${esc(C.common.roleStreamer)}</dd></div>
          <div><dt>${esc(c.createdAt)}</dt><dd>${formatTime(account.createdAt)}</dd></div>
        </dl>
        <div class="notice notice-info">
          <span aria-hidden="true">i</span>
          <p>${esc(c.notice)}</p>
        </div>
      </aside>
    </div>

    <section class="panel settings-timers">
      <div class="panel-head">
        <span class="panel-icon">⏱</span>
        <div><h2>${esc(c.timersTitle)}</h2><p>${esc(c.timersText)}</p></div>
      </div>
      <form class="form" method="post" action="/streamer/settings/timers">
        ${csrfField(csrf)}
        <div class="field-row">
          <label class="field">
            <span class="field-label">${esc(c.serviceRemoveLabel)}</span>
            <input type="number" name="serviceRemoveSeconds" min="0" max="86400" step="1" required
              value="${esc(settings.serviceRemoveSeconds)}">
            <span class="field-hint">${esc(c.serviceRemoveHint)}</span>
          </label>
          <label class="field">
            <span class="field-label">${esc(c.grantFreezeLabel)}</span>
            <input type="number" name="grantFreezeSeconds" min="0" max="86400" step="1" required
              value="${esc(settings.grantFreezeSeconds)}">
            <span class="field-hint">${esc(c.grantFreezeHint)}</span>
          </label>
        </div>
        <button class="btn btn-primary" type="submit">${esc(c.saveTimers)}</button>
        <p class="field-hint">${esc(c.timersNotice)}</p>
      </form>
    </section>

    <section class="panel settings-security">
      <div class="panel-head">
        <span class="panel-icon">🔐</span>
        <div><h2>${esc(c.securityTitle)}</h2><p>${esc(c.securityText)}</p></div>
      </div>
      ${
        securityQuestion
          ? `<div class="security-prompt">
              <span>${esc(c.securityCurrent)}</span>
              <strong>${esc(securityQuestion)}</strong>
            </div>`
          : notice(c.securityMissing, 'warn')
      }
      <div class="security-actions">
        <a class="btn btn-primary" href="/streamer/security">${esc(c.securityChange)}</a>
      </div>
      <p class="field-hint">${esc(c.securityNotice)}</p>
    </section>
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'settings', body, flashes, csrf });
}

export function streamerViewersPage({ account, streamer, csrf, flashes, viewers }) {
  const c = S.viewers;
  const rows = viewers
    .map(
      (v) => `<tr>
        <td>
          <span class="viewer-name">${esc(v.displayName)}</span>
          <span class="cell-sub">@${esc(v.username)}</span>
        </td>
        <td class="mono">${esc(v.uid)}</td>
        <td>
          <span class="pill pill-ok">${esc(fmt(c.available, { n: v.available }))}</span>
          ${v.frozen ? `<span class="cell-sub">${esc(fmt(c.frozen, { n: v.frozen }))}</span>` : ''}
        </td>
        <td>
          <form class="inline-note" method="post" action="/streamer/viewers/${esc(v.id)}/note">
            ${csrfField(csrf)}
            <input name="note" value="${esc(v.note || '')}" maxlength="60" placeholder="${esc(c.notePlaceholder)}"
              aria-label="${esc(c.noteLabel)}">
            <button class="btn btn-ghost btn-sm" type="submit">${esc(c.save)}</button>
          </form>
          <span class="field-hint">${esc(c.noteHint)}</span>
        </td>
        <td class="muted small">${
          v.lastRequestAt ? formatTime(v.lastRequestAt) : `<span>${esc(C.common.dash)}</span>`
        }</td>
      </tr>`
    )
    .join('');

  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: fmt(c.eyebrow, { roomId: streamer.roomId }),
      title: c.title,
      subtitle: c.subtitle,
      actions: `<a class="btn btn-ghost" href="/streamer/grants">${esc(c.grants)}</a>`
    })}
    ${
      viewers.length
        ? `<section class="panel">
            <div class="panel-head">
              <span class="panel-icon">👥</span>
              <div><h2>${esc(c.listTitle)}</h2><p>${esc(c.listText)}</p></div>
            </div>
            <div class="table-wrap"><table>
              <thead><tr>${c.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
              <tbody>${rows}</tbody>
            </table></div>
          </section>`
        : emptyState({
            icon: '👥',
            title: c.emptyTitle,
            text: c.emptyText,
            action: `<a class="btn btn-primary" href="/streamer/grants">${esc(c.emptyAction)}</a>`
          })
    }
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'viewers', body, flashes, csrf });
}

/* ------------------------------------------------------------------ */
/* 更改安全问题：第 1 步（验证原答案）                                 */
/* ------------------------------------------------------------------ */

export function streamerSecurityStartPage({ account, streamer, csrf, flashes, question }) {
  const c = C.security;
  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: c.eyebrow,
      title: c.startTitle,
      subtitle: c.startSubtitle,
      actions: `<a class="btn btn-ghost" href="/streamer/settings">${esc(c.back)}</a>`
    })}

    <section class="panel settings-security security-flow">
      <div class="panel-head">
        <span class="panel-icon">🔐</span>
        <div><h2>${esc(c.startTitle)}</h2><p>${esc(c.step1)}</p></div>
      </div>
      <div class="security-prompt">
        <span>${esc(c.currentLabel)}</span>
        <strong>${esc(question)}</strong>
      </div>
      <form class="form" method="post" action="/streamer/security/verify">
        ${csrfField(csrf)}
        <label class="field">
          <span class="field-label">${esc(c.answerLabel)}</span>
          <input type="password" name="answer" maxlength="100" autocomplete="current-password" required autofocus>
          <span class="field-hint">${esc(c.answerHint)}</span>
        </label>
        <div class="security-actions">
          <button class="btn btn-primary" type="submit">${esc(c.continue)}</button>
        </div>
      </form>
    </section>
  </div>`;

  return layout({ title: c.startTitle, account, streamer, active: 'settings', body, flashes, csrf });
}

/* ------------------------------------------------------------------ */
/* 更改安全问题：第 2 步（设置新问题）                                 */
/* ------------------------------------------------------------------ */

export function streamerSecurityNewPage({ account, streamer, csrf, flashes, question }) {
  const c = C.security;
  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: c.eyebrow,
      title: c.newTitle,
      subtitle: c.newSubtitle,
      actions: `<a class="btn btn-ghost" href="/streamer/settings">${esc(c.back)}</a>`
    })}

    <section class="panel settings-security security-flow">
      <div class="panel-head">
        <span class="panel-icon">✅</span>
        <div><h2>${esc(c.newTitle)}</h2><p>${esc(c.step2)}</p></div>
      </div>
      ${
        question
          ? `<div class="security-prompt">
              <span>${esc(c.currentLabel)}</span>
              <strong>${esc(question)}</strong>
            </div>`
          : notice(c.noQuestion, 'warn')
      }
      <form class="form" method="post" action="/streamer/security/update">
        ${csrfField(csrf)}
        <label class="field">
          <span class="field-label">${esc(c.newQuestionLabel)}</span>
          <input name="question" value="${esc(question)}" maxlength="80" required placeholder="${esc(
            C.register.securityQuestionPlaceholder
          )}">
        </label>
        <div class="field-row">
          <label class="field">
            <span class="field-label">${esc(c.newAnswerLabel)}</span>
            <input type="password" name="answer" maxlength="100" autocomplete="new-password" required>
          </label>
          <label class="field">
            <span class="field-label">${esc(c.newAnswer2Label)}</span>
            <input type="password" name="answer2" maxlength="100" autocomplete="new-password" required>
          </label>
        </div>
        <p class="field-hint">${esc(c.note)}</p>
        <div class="security-actions">
          <button class="btn btn-primary" type="submit">${esc(c.save)}</button>
          <a class="btn btn-ghost" href="/streamer/settings">${esc(c.back)}</a>
        </div>
      </form>
    </section>
  </div>`;

  return layout({ title: c.newTitle, account, streamer, active: 'settings', body, flashes, csrf });
}
