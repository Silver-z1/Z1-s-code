import { CONTENT } from '../content.js';
import { esc, authLayout, csrfField, notice } from './ui.js';

const C = CONTENT;

function authMessages(mode) {
  const c = C.client.auth;
  return esc(
    JSON.stringify({
      mode,
      support: c.support,
      deriving: c.deriving,
      saltFailed: c.saltFailed,
      network: c.network,
      passwordShort: c.passwordShort,
      passwordLong: c.passwordLong,
      passwordMismatch: c.passwordMismatch,
      identifierRequired: c.identifierRequired,
      usernameRequired: c.usernameRequired,
      displayNameRequired: c.displayNameRequired,
      roomRequired: c.roomRequired,
      roomNameRequired: c.roomNameRequired,
      answerRequired: c.answerRequired,
      submitFailed: c.submitFailed
    })
  );
}

export function loginPage({ csrf, flashes, next = '', identifier = '', error = '' }) {
  const c = C.login;
  const body = `
    <div class="auth-head">
      <p class="eyebrow">${esc(c.eyebrow)}</p>
      <h1>${esc(c.title)}</h1>
      <p>${esc(c.lead)}</p>
    </div>
    ${error ? notice(error, 'bad') : ''}
    ${flashes.map((f) => notice(f.message, f.type === 'bad' ? 'bad' : 'info')).join('')}
    <form class="form" method="post" action="/login" data-auth-form data-mode="login"
      data-auth-messages="${authMessages('login')}" data-salt-url="/api/auth/salt" data-iterations="100000">
      ${csrfField(csrf)}
      <input type="hidden" name="next" value="${esc(next)}">
      <label class="field">
        <span class="field-label">${esc(c.identifierLabel)}</span>
        <input name="identifier" value="${esc(identifier)}" maxlength="20" autocomplete="username" required autofocus placeholder="${esc(
          c.identifierPlaceholder
        )}">
      </label>
      <label class="field">
        <span class="field-label">${esc(c.passwordLabel)}</span>
        <input type="password" name="password" maxlength="72" autocomplete="current-password" required placeholder="${esc(
          c.passwordPlaceholder
        )}">
      </label>
      <p class="field-hint auth-forgot"><span>${esc(c.forgot)}</span>
        <a href="/forgot?role=user">${esc(c.forgotUser)}</a>
        <a href="/forgot?role=streamer">${esc(c.forgotStreamer)}</a></p>
      <button class="btn btn-primary btn-block" type="submit">${esc(c.submit)}</button>
    </form>
    <p class="auth-switch">${esc(c.switchText)}<a href="/register">${esc(c.switchRegister)}</a></p>`;

  return authLayout({
    title: C.nav.login,
    body,
    flashes,
    asideTitle: c.asideTitle,
    asideText: c.asideText,
    points: c.points
  });
}

export function registerPage({
  csrf,
  flashes,
  values = {},
  error = '',
  hasStreamer = true,
  allowRegistration = true
}) {
  const c = C.register;
  const v = (key) => esc(values[key] || '');
  const required = `<em>${esc(c.required)}</em>`;

  const form = `
    <form class="form" method="post" action="/register" data-auth-form data-mode="register"
      data-auth-messages="${authMessages('register')}" data-iterations="100000">
      ${csrfField(csrf)}
      <div class="field-row">
        <label class="field">
          <span class="field-label">${esc(c.usernameLabel)} ${required}</span>
          <input name="username" value="${v('username')}" maxlength="20" autocomplete="username" required placeholder="${esc(
            c.usernamePlaceholder
          )}">
          <span class="field-hint">${esc(c.usernameHint)}</span>
        </label>
        <label class="field">
          <span class="field-label">${esc(c.displayNameLabel)} ${required}</span>
          <input name="displayName" value="${v('displayName')}" maxlength="20" required placeholder="${esc(
            c.displayNamePlaceholder
          )}">
        </label>
      </div>
      <div class="field-row">
        <label class="field">
          <span class="field-label">${esc(c.securityQuestionLabel)} ${required}</span>
          <input name="securityQuestion" value="${v('securityQuestion')}" maxlength="80" required placeholder="${esc(
            c.securityQuestionPlaceholder
          )}">
        </label>
        <label class="field">
          <span class="field-label">${esc(c.securityAnswerLabel)} ${required}</span>
          <input name="securityAnswer" value="${v('securityAnswer')}" maxlength="100" required autocomplete="off" placeholder="${esc(
            c.securityAnswerPlaceholder
          )}">
        </label>
      </div>
      <p class="field-hint">${esc(c.securityHint)}</p>
      <div class="field-row">
        <label class="field">
          <span class="field-label">${esc(c.passwordLabel)} ${required}</span>
          <input type="password" name="password" maxlength="72" autocomplete="new-password" required placeholder="${esc(
            c.passwordPlaceholder
          )}">
        </label>
        <label class="field">
          <span class="field-label">${esc(c.password2Label)} ${required}</span>
          <input type="password" name="password2" maxlength="72" autocomplete="new-password" required placeholder="${esc(
            c.password2Placeholder
          )}">
        </label>
      </div>
      <button class="btn btn-primary btn-block" type="submit">${esc(c.userSubmit)}</button>
    </form>`;

  const body = `
    <div class="auth-head">
      <p class="eyebrow">${esc(c.eyebrow)}</p>
      <h1>${esc(c.userTitle)}</h1>
      <p>${esc(c.userLead)}</p>
    </div>
    ${!hasStreamer ? notice(c.singleNote, 'info') : ''}
    ${error ? notice(error, 'bad') : ''}
    ${flashes.map((f) => notice(f.message, f.type === 'bad' ? 'bad' : 'info')).join('')}
    ${
      !hasStreamer
        ? `<p class="panel-foot"><a class="btn btn-primary" href="/login">${esc(C.register.switchLogin)}</a></p>`
        : allowRegistration
          ? form
          : notice(c.registrationClosed, 'warn')
    }
    <p class="auth-switch">${esc(c.switchText)}<a href="/login">${esc(c.switchLogin)}</a></p>
    <p class="auth-fineprint">${esc(c.fineprint)}</p>`;

  return authLayout({
    title: C.nav.register,
    body,
    flashes,
    asideTitle: c.asideUserTitle,
    asideText: c.asideUserText,
    points: c.userPoints
  });
}

export function forgotPage({
  csrf,
  flashes,
  role = 'user',
  identifier = '',
  account = null,
  streamer = null,
  error = ''
}) {
  const c = C.forgot;
  const isStreamer = role === 'streamer';
  const current = isStreamer ? streamer : account;
  const question = current?.securityQuestion || '';
  const username = current?.username || '';

  const tabs = `<div class="role-tabs role-tabs-compact" role="tablist" aria-label="${esc(c.roleLabel)}">
    <a class="role-tab${isStreamer ? '' : ' is-active'}" href="/forgot?role=user" role="tab" aria-selected="${!isStreamer}">
      <span class="role-tab-icon">👤</span>
      <span><strong>${esc(c.roleUser)}</strong><small>${esc(c.roleUserHint)}</small></span>
    </a>
    <a class="role-tab${isStreamer ? ' is-active' : ''}" href="/forgot?role=streamer" role="tab" aria-selected="${isStreamer}">
      <span class="role-tab-icon">🎙</span>
      <span><strong>${esc(c.roleStreamer)}</strong><small>${esc(c.roleStreamerHint)}</small></span>
    </a>
  </div>`;

  let panel;
  if (isStreamer && !streamer) {
    panel = notice(c.noStreamer, 'warn');
  } else if (!isStreamer && !identifier) {
    panel = `<form class="form" method="get" action="/forgot">
      <input type="hidden" name="role" value="user">
      <div class="auth-head auth-head-tight">
        <h2>${esc(c.queryTitle)}</h2>
        <p>${esc(c.queryText)}</p>
      </div>
      <label class="field">
        <span class="field-label">${esc(c.identifierLabel)}</span>
        <input name="identifier" maxlength="20" autocomplete="username" required autofocus placeholder="${esc(
          c.identifierPlaceholder
        )}">
      </label>
      <button class="btn btn-primary btn-block" type="submit">${esc(c.query)}</button>
    </form>`;
  } else if (!current) {
    panel = notice(isStreamer ? c.noStreamer : c.noUser, 'warn');
  } else if (!question) {
    panel = notice(c.noQuestion, 'warn');
  } else {
    panel = `<form class="form" method="post" action="/forgot" data-auth-form data-mode="reset"
        data-auth-messages="${authMessages('reset')}" data-salt-url="/api/auth/salt"
        data-identifier="${esc(username)}" data-iterations="100000">
        ${csrfField(csrf)}
        <input type="hidden" name="role" value="${isStreamer ? 'streamer' : 'user'}">
        <input type="hidden" name="identifier" value="${esc(username)}">
        <div class="security-prompt">
          <span>${esc(c.questionLabel)}</span>
          <strong>${esc(question)}</strong>
        </div>
        <label class="field">
          <span class="field-label">${esc(c.answerLabel)}</span>
          <input name="answer" maxlength="100" autocomplete="off" required autofocus placeholder="${esc(
            c.answerPlaceholder
          )}">
        </label>
        <label class="field">
          <span class="field-label">${esc(c.newPasswordLabel)}</span>
          <input type="password" name="password" maxlength="72" autocomplete="new-password" required placeholder="${esc(
            c.newPasswordPlaceholder
          )}">
        </label>
        <label class="field">
          <span class="field-label">${esc(c.newPassword2Label)}</span>
          <input type="password" name="password2" maxlength="72" autocomplete="new-password" required placeholder="${esc(
            c.newPassword2Placeholder
          )}">
        </label>
        <button class="btn btn-primary btn-block" type="submit">${esc(c.submit)}</button>
      </form>
      ${notice(c.notice, 'info')}`;
  }

  const body = `
    <div class="auth-head">
      <p class="eyebrow">${esc(c.eyebrow)}</p>
      <h1>${esc(c.title)}</h1>
      <p>${esc(c.lead)}</p>
    </div>
    ${tabs}
    ${error ? notice(error, 'bad') : ''}
    ${flashes.map((f) => notice(f.message, f.type === 'bad' ? 'bad' : 'info')).join('')}
    ${panel}
    ${
      isStreamer || identifier
        ? `<p class="auth-switch"><a href="/forgot?role=${isStreamer ? 'streamer' : 'user'}">← ${esc(c.backQuery)}</a></p>`
        : ''
    }
    <p class="auth-switch"><a href="/login">← ${esc(c.backLogin)}</a></p>`;

  return authLayout({
    title: c.title,
    body,
    flashes,
    asideTitle: c.asideTitle,
    asideText: c.asideText,
    points: c.points
  });
}
