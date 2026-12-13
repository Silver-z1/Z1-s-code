import { CONTENT, fmt } from '../content.js';
import {
  esc,
  layout,
  csrfField,
  formatTime,
  statusPill,
  progressBar,
  statCard,
  emptyState,
  pageHead,
  notice,
  ICONS
} from './ui.js';

const C = CONTENT;

function statusTabs(base, current, counts) {
  const keys = ['', 'pending', 'approved', 'rejected', 'canceled'];
  return `<nav class="tabs" aria-label="${esc(C.common.filterStatus)}">
    ${C.requests.tabs
      .map((label, i) => {
        const key = keys[i];
        const count = key ? counts[key] || 0 : counts.all || 0;
        return `<a class="tab${current === key ? ' is-active' : ''}" href="${base}${key ? `?status=${key}` : ''}"${
          current === key ? ' aria-current="page"' : ''
        }>${esc(label)}${count ? `<span class="tab-count">${count}</span>` : ''}</a>`;
      })
      .join('')}
  </nav>`;
}

export function userDashboardPage({ account, streamer, csrf, flashes, cards, requests, stats }) {
  const c = C.me;
  const cardHtml = cards
    .map((card) => {
      const service = card.service;
      const s = card.streamer;
      const available = card.available;
      const maxAmount = Math.min(99, available);
      const removed = Boolean(service.deleted);
      const status = removed
        ? `<span class="pill pill-muted">${esc(c.card.removed)}</span>`
        : available > 0
          ? `<span class="pill pill-ok">${esc(c.card.available)}</span>`
          : card.held > 0
            ? `<span class="pill pill-warn">${esc(c.card.auditing)}</span>`
            : `<span class="pill pill-muted">${esc(c.card.usedUp)}</span>`;

      return `<article class="my-card${removed ? ' is-removed' : ''}" id="svc-${esc(service.id)}">
        <div class="my-card-head">
          <div class="my-card-title">
            <h3>${esc(service.name)}</h3>
            <a class="my-card-room" href="/">${esc(s.displayName)} <span class="mono">#${esc(
              s.roomId
            )}</span></a>
          </div>
          ${status}
        </div>
        <div class="my-balance">
          <div class="my-balance-main"><strong>${available}</strong><span>${esc(c.card.availableUnit)}</span></div>
          <div class="my-balance-side">
            <span>${esc(fmt(c.card.held, { n: card.held }))}</span>
            <span>${esc(fmt(c.card.granted, { n: card.granted }))}</span>
          </div>
        </div>
        ${progressBar(available, Math.max(card.granted, available), `${service.name} ${c.card.availableUnit}`)}
        ${card.note ? `<p class="my-note">${esc(fmt(c.card.note, { note: card.note }))}</p>` : ''}
        ${
          removed
            ? `<p class="my-empty-hint">${esc(c.card.removedHint)}</p>`
            : available > 0
            ? `<details class="redeem-box">
                <summary><span>${esc(c.card.redeem)}</span><span class="redeem-hint">${esc(c.card.redeemHint)}</span></summary>
                <form class="form form-compact" method="post" action="/me/requests">
                  ${csrfField(csrf)}
                  <input type="hidden" name="cardId" value="${esc(card.id)}">
                  <div class="field-row">
                    <label class="field">
                      <span class="field-label">${esc(c.card.amount)}</span>
                      <input type="number" name="amount" value="1" min="1" max="${maxAmount}" step="1" required>
                    </label>
                    <label class="field">
                      <span class="field-label">${esc(c.card.noteLabel)}</span>
                      <input name="note" maxlength="200" placeholder="${esc(c.card.notePlaceholder)}">
                    </label>
                  </div>
                  <button class="btn btn-primary btn-block" type="submit">${esc(c.card.submit)}</button>
                  <p class="field-hint">${esc(fmt(c.card.freeze, { name: s.displayName }))}</p>
                </form>
              </details>`
            : `<p class="my-empty-hint">${
                card.held > 0 ? esc(fmt(c.card.frozenHint, { n: card.held })) : esc(c.card.usedHint)
              }</p>`
        }
      </article>`;
    })
    .join('');

  const requestRows = requests
    .map(
      (r) => `<tr>
        <td class="mono">${esc(r.code)}</td>
        <td>${esc(r.service.name)}<span class="cell-sub">${esc(r.streamer.displayName)} #${esc(r.streamer.roomId)}</span></td>
        <td class="num">${r.amount}</td>
        <td>${statusPill(r.status)}</td>
        <td class="muted small">${formatTime(r.createdAt)}</td>
      </tr>`
    )
    .join('');

  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: c.eyebrow,
      title: c.title,
      subtitle: esc(fmt(c.subtitle, { uid: account.uid })),
      actions: `<a class="btn btn-ghost" href="/me/requests">${esc(c.requestsLink)}</a><a class="btn btn-ghost" href="/me/settings">${esc(
        c.settingsLink
      )}</a><a class="btn btn-primary" href="/">${esc(c.roomsLink)}</a>`
    })}

    ${
      stats.frozenAmount
        ? `<div class="notice notice-info">
            <span aria-hidden="true">⏳</span>
            <p>${esc(fmt(c.frozenBanner, { n: stats.frozenAmount }))}</p>
          </div>`
        : ''
    }

    <div class="uid-bar">
      <div class="uid-copy">
        <span class="uid-label">${esc(c.uidLabel)}</span>
        <strong class="mono">${esc(account.uid)}</strong>
      </div>
      <button class="btn btn-ghost btn-sm" type="button" data-copy="${esc(account.uid)}" data-copied-label="${esc(
        C.common.copied
      )}" data-copy-failed="${esc(C.common.copyFailed)}">${esc(C.common.copy)}</button>
      <span class="uid-hint">${esc(fmt(c.uidHint, { username: account.username }))}</span>
    </div>

    <div class="stat-grid">
      ${statCard({ label: c.stats.available[0], value: stats.available, hint: c.stats.available[1], tone: 'ok' })}
      ${statCard({ label: c.stats.held[0], value: stats.held, hint: c.stats.held[1] })}
      ${statCard({ label: c.stats.granted[0], value: stats.granted, hint: fmt(c.stats.granted[1], { n: stats.serviceCount }) })}
      ${statCard({ label: c.stats.redeemed[0], value: stats.redeemed, hint: c.stats.redeemed[1] })}
    </div>

    ${
      cards.length
        ? `<div class="my-grid">${cardHtml}</div>`
        : emptyState({
            icon: '🎫',
            title: c.emptyTitle,
            text: c.emptyText,
            action: `<a class="btn btn-primary" href="/">${esc(c.emptyRooms)}</a><a class="btn btn-ghost" href="/guide">${esc(
              c.emptyGuide
            )}</a>`
          })
    }

    <section class="panel">
      <div class="panel-head">
        <span class="panel-icon">🧾</span>
        <div><h2>${esc(c.recent.title)}</h2><p>${esc(c.recent.subtitle)}</p></div>
        <a class="panel-link" href="/me/requests">${esc(c.requestsLink)} ${ICONS.arrow}</a>
      </div>
      ${
        requests.length
          ? `<div class="table-wrap"><table>
              <thead><tr>${c.table.map((h, index) => `<th class="${index === 1 ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead>
              <tbody>${requestRows}</tbody>
            </table></div>`
          : emptyState({ icon: '🧾', title: c.recent.emptyTitle, text: c.recent.emptyText })
      }
    </section>
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'me', body, flashes, csrf });
}

export function userRequestsPage({ account, streamer, csrf, flashes, status, counts, requests }) {
  const c = C.requests;
  const rows = requests
    .map((r) => {
      const canCancel = r.status === 'pending';
      return `<tr>
        <td>
          <span class="mono">${esc(r.code)}</span>
          ${r.userNote ? `<span class="cell-sub">${esc(fmt(c.userNote, { note: r.userNote }))}</span>` : ''}
        </td>
        <td>${esc(r.service.name)}<span class="cell-sub">${esc(r.streamer.displayName)} #${esc(r.streamer.roomId)}</span></td>
        <td class="num">${r.amount}</td>
        <td>${statusPill(r.status)}</td>
        <td class="muted small">${formatTime(r.createdAt)}</td>
        <td class="cell-actions">
          ${
            canCancel
              ? `<form method="post" action="/me/requests/${esc(r.id)}/cancel">
                   ${csrfField(csrf)}
                   <button class="btn btn-ghost btn-sm" type="submit">${esc(c.cancel)}</button>
                 </form>`
              : r.status === 'approved'
                ? `<span class="muted small">${formatTime(r.decidedAt)}</span>`
                : r.streamerNote
                  ? `<span class="muted small" title="${esc(r.streamerNote)}">${esc(c.streamerNote)}</span>`
                  : `<span class="muted small">${esc(C.common.dash)}</span>`
          }
        </td>
      </tr>`;
    })
    .join('');

  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: c.eyebrow,
      title: c.title,
      subtitle: esc(c.subtitle),
      actions: `<a class="btn btn-ghost" href="/me">${esc(c.backMe)}</a><a class="btn btn-primary" href="/">${esc(c.rooms)}</a>`
    })}

    ${statusTabs('/me/requests', status, counts)}

    ${
      requests.length
        ? `<div class="panel">
            <div class="table-wrap"><table>
              <thead><tr>${c.headers
                .map((h, i) => `<th class="${i === 2 ? 'num' : ''}">${esc(h)}</th>`)
                .join('')}</tr></thead>
              <tbody>${rows}</tbody>
            </table></div>
          </div>`
        : emptyState({
            icon: '🗂',
            title: status ? c.emptyFilterTitle : c.emptyTitle,
            text: status ? c.emptyFilterText : c.emptyText,
            action: `<a class="btn btn-ghost" href="/me/requests">${esc(c.viewAll)}</a><a class="btn btn-primary" href="/me">${esc(
              c.goMe
            )}</a>`
          })
    }
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'requests', body, flashes, csrf });
}

export function userSettingsPage({ account, streamer, csrf, flashes }) {
  const c = C.me.settings;
  const hasQuestion = Boolean(account.securityQuestion);

  const body = `
  <div class="wrap page">
    ${pageHead({
      eyebrow: c.eyebrow,
      title: c.title,
      subtitle: c.subtitle,
      actions: `<a class="btn btn-ghost" href="/me">${esc(c.backMe)}</a>`
    })}

    <div class="settings-grid">
      <section class="panel">
        <div class="panel-head">
          <span class="panel-icon">🆔</span>
          <div><h2>${esc(c.uidLabel)}</h2><p>${esc(c.uidHint)}</p></div>
        </div>
        <div class="settings-readonly">
          <strong class="mono">${esc(account.uid)}</strong>
          <span class="uid-hint">${esc(c.uidHint)}</span>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <span class="panel-icon">👤</span>
          <div><h2>${esc(c.usernameTitle)}</h2><p>${esc(c.usernameText)}</p></div>
        </div>
        <form class="form" method="post" action="/me/settings/username">
          ${csrfField(csrf)}
          <label class="field">
            <span class="field-label">${esc(c.usernameLabel)}</span>
            <input value="${esc(account.username)}" disabled>
          </label>
          <label class="field">
            <span class="field-label">${esc(c.usernameNewLabel)}</span>
            <input name="username" maxlength="20" autocomplete="username" required placeholder="${esc(
              c.usernamePlaceholder
            )}">
          </label>
          ${notice(c.usernameNotice, 'info')}
          <button class="btn btn-primary" type="submit">${esc(c.usernameSave)}</button>
        </form>
      </section>

      <section class="panel">
        <div class="panel-head">
          <span class="panel-icon">🔐</span>
          <div><h2>${esc(c.securityTitle)}</h2><p>${esc(c.securityText)}</p></div>
        </div>
        <div class="settings-note">
          <span class="field-label">${esc(c.securityCurrent)}</span>
          <p>${esc(hasQuestion ? account.securityQuestion : c.securityMissing)}</p>
        </div>
        <form class="form" method="post" action="/me/settings/security">
          ${csrfField(csrf)}
          ${
            hasQuestion
              ? `<label class="field">
                  <span class="field-label">${esc(c.securityCurrentAnswer)}</span>
                  <input name="currentAnswer" maxlength="100" autocomplete="off" required placeholder="${esc(
                    c.securityCurrentAnswerHint
                  )}">
                </label>`
              : ''
          }
          <label class="field">
            <span class="field-label">${esc(c.securityNewQuestion)}</span>
            <input name="question" maxlength="80" required placeholder="${esc(c.securityNewQuestion)}">
          </label>
          <div class="field-row">
            <label class="field">
              <span class="field-label">${esc(c.securityNewAnswer)}</span>
              <input name="answer" maxlength="100" autocomplete="off" required>
            </label>
            <label class="field">
              <span class="field-label">${esc(c.securityNewAnswer2)}</span>
              <input name="answer2" maxlength="100" autocomplete="off" required>
            </label>
          </div>
          ${notice(c.securityNotice, 'info')}
          <button class="btn btn-primary" type="submit">${esc(c.securitySave)}</button>
        </form>
      </section>

      <section class="panel panel-danger">
        <div class="panel-head">
          <span class="panel-icon">⚠️</span>
          <div><h2>${esc(c.deleteTitle)}</h2><p>${esc(c.deleteText)}</p></div>
        </div>
        <p class="field-hint">${esc(c.deleteHint)}</p>
        <a class="btn btn-danger" href="/me/delete">${esc(c.deleteButton)}</a>
      </section>
    </div>
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'settings', body, flashes, csrf });
}

export function userDeletePage({ account, streamer, csrf, flashes }) {
  const c = C.me.delete;
  const body = `
  <div class="wrap page page-narrow">
    ${pageHead({
      eyebrow: c.eyebrow,
      title: c.title,
      subtitle: c.subtitle,
      actions: `<a class="btn btn-ghost" href="/me/settings">${esc(c.cancel)}</a>`
    })}
    <div class="notice notice-bad">
      <span aria-hidden="true">⚠️</span>
      <div>
        <strong>${esc(c.warningTitle)}</strong>
        <ul class="notice-list">${c.warningItems.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
      </div>
    </div>
    ${notice(c.keepHint, 'warn')}
    <section class="panel">
      <form class="form" method="post" action="/me/delete">
        ${csrfField(csrf)}
        <label class="field">
          <span class="field-label">${esc(c.usernameLabel)}</span>
          <input name="username" maxlength="20" autocomplete="off" required placeholder="${esc(account.username)}">
        </label>
        <label class="field">
          <span class="field-label">${esc(c.confirmLabel)}</span>
          <input name="confirmText" maxlength="20" autocomplete="off" required placeholder="${esc(c.confirmPlaceholder)}">
          <span class="field-hint">${esc(c.confirmHint)}</span>
        </label>
        ${notice(c.notice, 'bad')}
        <div class="form-actions">
          <button class="btn btn-danger" type="submit">${esc(c.submit)}</button>
          <a class="btn btn-ghost" href="/me/settings">${esc(c.cancel)}</a>
        </div>
      </form>
    </section>
  </div>`;

  return layout({ title: c.title, account, streamer, active: 'settings', body, flashes, csrf });
}
