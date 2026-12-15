// Storydom - screens, routing and wiring.

import { getStore, demoMode } from './store.js';
import { CONFIG } from './config.js';
import {
  html, raw, escapeHtml, norm, PAGE_TYPES, FIELD_LINK_RE, sanitizeHtml, htmlToText, pageLinkTitles, isEmptyLabelLine,
  isFirstAppearance, isAppearsIn, fieldLinkTitles, sortPages,
  timeAgo, formatDate, resizeImage, accentPalette, ACCENT_SWATCHES,
} from './util.js';
import { mountBodyEditor, attachFieldLinking, attachPagePicker, attachBookPicker, closePicker } from './editor.js';

const app = document.getElementById('app');
const state = { user: null, bundle: null, dirty: false, lastHash: location.hash, ignoreHash: false, store: null };
let store;

// ---------------- Boot & routing ----------------

async function boot() {
  try {
    store = getStore();
    state.user = await store.currentUser();
  } catch (e) {
    app.innerHTML = String(html`<div class="fatal"><h1>Storydom couldn't start</h1><p>${e.message}</p></div>`);
    return;
  }
  store.onAuthChange((u, event) => {
    const had = !!state.user;
    state.user = u;
    // Arrived from a "reset your password" email: ask for the new password.
    if (event === 'PASSWORD_RECOVERY') { state.recovering = true; return viewSetPassword(); }
    if (had !== !!u && !state.recovering) { state.bundle = null; route(); }
  });
  window.addEventListener('hashchange', onHash);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && state.user && !state.recovering) {
      e.preventDefault();
      openJump();
    }
  });
  setupPreviews();
  window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });
  route();
}

async function onHash() {
  if (state.ignoreHash) { state.ignoreHash = false; return; }
  if (state.dirty) {
    const target = location.hash;
    state.ignoreHash = true;
    location.hash = state.lastHash;
    if (!(await ask('You have unsaved changes. Leave this page without saving them?', { ok: 'Leave without saving', danger: true }))) return;
    state.dirty = false;
    location.hash = target;
    return;
  }
  route();
}

// In-page yes/no dialog (the browser's confirm() is blocked in some places).
function ask(message, { ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'dialog-backdrop';
    wrap.innerHTML = String(html`<div class="dialog" role="alertdialog" aria-modal="true" aria-label="${message}">
      <p>${message}</p>
      <div class="row-end"><button class="btn ghost" data-no>${cancel}</button><button class="btn ${danger ? 'danger-solid' : 'btn-accent'}" data-yes>${ok}</button></div></div>`);
    const done = (v) => { wrap.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(false); } };
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap || e.target.closest('[data-no]')) done(false);
      else if (e.target.closest('[data-yes]')) done(true);
    });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(wrap);
    wrap.querySelector('[data-yes]').focus();
  });
}

function parseHash() {
  let h = location.hash.replace(/^#/, '') || '/';
  if (/(^|&)(access_token|error|error_description|type)=/.test(h)) h = '/';
  const [path, qs] = h.split('?');
  return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

const go = (hash) => { location.hash = hash; };
const S = (sid, ...rest) => '#/s/' + [sid, ...rest].map(encodeURIComponent).join('/');

async function route() {
  closePicker();
  state.lastHash = location.hash;
  const { parts, query } = parseHash();
  try {
    if (state.recovering) return viewSetPassword();
    if (!state.user) return viewAuth();
    if (parts[0] !== 's') {
      applyAccent(null);
      return await viewStories();
    }
    const sid = parts[1];
    if (state.bundle?.story.id !== sid) {
      app.innerHTML = '<div class="loading">Loading…</div>';
      state.bundle = await store.openStory(sid);
    }
    const b = state.bundle;
    if (!b) return notFound('That Story could not be found.');
    state.hasStories = true;
    applyAccent(b.story.accent);
    document.title = `${b.story.title} · Storydom`;
    await store.loadImages([b.story.header_image_id]);
    const [, , section, pid, sub] = parts;
    if (!section) return await viewHome(b);
    if (section === 'all') return await viewCategory(b, pid);
    if (section === 'new') return viewNew(b, query);
    if (section === 'search') return viewSearch(b, query.q || '');
    if (section === 'trash') return viewTrash(b);
    if (section === 'settings') return viewSettings(b);
    if (section === 'p') {
      const page = b.pages.find((p) => p.id === pid);
      if (!page) return notFound('That page could not be found.');
      if (page.deleted_at && sub !== 'history') return notFound(`“${page.title}” is in the Trash.`, S(sid, 'trash'), 'Open the Trash');
      await store.loadImages([page.portrait_id]);
      if (!sub) return await viewPage(b, page);
      if (sub === 'edit') return viewEdit(b, page);
      if (sub === 'history') return await viewHistory(b, page, query.v);
    }
    notFound('That page could not be found.');
  } catch (e) {
    console.error(e);
    render(shell(html`<div class="narrow"><div class="notice error"><b>Something went wrong.</b> ${e.message}</div><p><a href="#/">Back to My Stories</a></p></div>`));
  }
}

function render(content) {
  app.innerHTML = String(content);
  window.scrollTo(0, 0);
}

function notFound(msg, href = '#/', label = 'Back to My Stories') {
  render(shell(html`<div class="narrow empty-state"><h1>Not here</h1><p>${msg}</p><p><a class="btn" href="${href}">${label}</a></p></div>`, state.bundle));
}

// ---------------- Look ----------------

function applyAccent(hex) {
  const p = accentPalette(hex || '#7a3fd1');
  const r = document.documentElement.style;
  r.setProperty('--accent', p.accent);
  r.setProperty('--on-accent', p.onAccent);
  r.setProperty('--link-light', p.linkLight);
  r.setProperty('--link-dark', p.linkDark);
  if (!hex) document.title = 'Storydom - Fandom for Writers';
}

let toastTimer;
function toast(msg, kind = 'ok') {
  let el = document.querySelector('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), kind === 'error' ? 6000 : 2600);
}

const monogram = (title) => escapeHtml((title || '?').trim().charAt(0).toUpperCase() || '?');

function shell(content, b = null, active = '') {
  const s = b?.story;
  const header = s ? html`
    <div class="story-header ${store.image(s.header_image_id) ? 'has-img' : ''}">
      ${store.image(s.header_image_id) ? html`<img class="sh-img" src="${store.image(s.header_image_id)}" alt="">` : ''}
      <div class="sh-inner">
        <a class="sh-title" href="${S(s.id)}">${s.title}</a>
        <nav class="sh-nav">
          ${[['', 'Home'], ['all/book', 'Books'], ['all/character', 'Characters'], ['all/location', 'Locations'], ['all/event', 'Events'], ['all/note', 'Notes']].map(([path, label]) => html`
            <a href="${'#/s/' + s.id + (path ? '/' + path : '')}" class="${active === (path || 'home') ? 'on' : ''}">${label}</a>`)}
          <span class="sh-spacer"></span>
          <a href="${S(s.id, 'trash')}" class="${active === 'trash' ? 'on' : ''}">Trash</a>
          <a href="${S(s.id, 'settings')}" class="${active === 'settings' ? 'on' : ''}">Settings</a>
          <a class="btn btn-accent sh-new" href="${S(s.id, 'new')}">+ New page</a>
        </nav>
      </div>
    </div>` : '';
  return html`
    <header class="topbar">
      <a class="brand" href="#/"><span class="brand-mark">S</span><span class="brand-name">Storydom</span><span class="brand-tag">Fandom for Writers</span></a>
      ${s ? html`<form class="top-search" data-search><input type="search" name="q" placeholder="Search ${s.title}…" aria-label="Search this Story"></form>` : ''}
      <nav class="top-nav">
        <button class="jump-btn" data-jump-open title="Jump to a page">Jump to… <kbd>${isMac ? '⌘' : 'Ctrl'} K</kbd></button>
        <a href="#/">My Stories</a>
        ${demoMode ? html`<button class="linkish" data-preview-auth title="See the sign-in screen (demo only)">Sign-in screen</button>` : html`<button class="linkish" data-signout>Sign out</button>`}
      </nav>
    </header>
    ${demoMode ? html`<div class="demo-banner">Demo mode: everything is saved only in this browser. Connect Supabase (see README) to save to your account.</div>` : ''}
    ${backupDue() ? html`<div class="backup-banner" data-backup-banner>
      <span>${lastExport() ? `Your last backup was ${timeAgo(new Date(lastExport()).toISOString())}.` : "You haven't backed up your Stories yet."} A fresh copy keeps your work safe.</span>
      <button class="btn small btn-accent" data-backup-now>Export everything</button>
      <button class="linkish small" data-backup-later>Remind me next week</button></div>` : ''}
    ${header}
    <main class="main">${content}</main>`;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// ----- Backup reminder: nudges after 30 days without an Export (tracked per browser) -----
const BACKUP_DAYS = 30;
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const lastExport = () => +ls.get('storydom-last-export') || 0;
function backupDue() {
  if (!state.hasStories) return false;
  if (!ls.get('storydom-backup-start')) ls.set('storydom-backup-start', String(Date.now()));
  const since = Math.max(lastExport(), +ls.get('storydom-backup-start'));
  const snoozed = (+ls.get('storydom-backup-snooze') || 0) > Date.now();
  return !snoozed && Date.now() - since > BACKUP_DAYS * 86400000;
}

async function doExport(btn) {
  if (btn) btn.disabled = true;
  try {
    const data = await store.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `storydom-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    ls.set('storydom-last-export', String(Date.now()));
    app.querySelector('[data-backup-banner]')?.remove();
    toast(`Exported ${data.stories.length} ${data.stories.length === 1 ? 'Story' : 'Stories'}. Keep the file somewhere safe.`);
  } catch (err) { toast(err.message, 'error'); }
  if (btn) btn.disabled = false;
}

// Shell-level wiring (search box, sign out, jump, backup banner). Call after every render.
function wireShell() {
  app.querySelector('[data-jump-open]')?.addEventListener('click', openJump);
  app.querySelector('[data-preview-auth]')?.addEventListener('click', () => viewAuth('signin',
    'Preview only: in demo mode there are no real accounts, so any email and password just brings you back. Real sign-in starts once Supabase is connected.'));
  app.querySelector('[data-backup-now]')?.addEventListener('click', (e) => doExport(e.target));
  app.querySelector('[data-backup-later]')?.addEventListener('click', () => {
    ls.set('storydom-backup-snooze', String(Date.now() + 7 * 86400000));
    app.querySelector('[data-backup-banner]')?.remove();
  });
  app.querySelector('[data-search]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = e.target.q.value.trim();
    if (q) go(S(state.bundle.story.id, 'search') + '?q=' + encodeURIComponent(q));
  });
  app.querySelectorAll('[data-signout]').forEach((el) => el.addEventListener('click', async () => {
    await store.signOut();
    state.user = null; state.bundle = null;
    go('#/');
    route();
  }));
}

// ---------------- Links & rendering helpers ----------------

function linkTarget(b, title, newType) {
  const p = store.findByTitle(b, title);
  return p
    ? { href: S(b.story.id, 'p', p.id), red: false }
    : { href: S(b.story.id, 'new') + '?title=' + encodeURIComponent(title.trim()) + (newType ? '&type=' + newType : ''), red: true };
}

function renderFieldValue(b, value, label = '') {
  let out = '';
  let last = 0;
  for (const m of String(value).matchAll(FIELD_LINK_RE)) {
    out += escapeHtml(value.slice(last, m.index));
    const t = linkTarget(b, m[1], isFirstAppearance(label) || isAppearsIn(label) ? 'book' : null);
    out += `<a class="wl${t.red ? ' red' : ''}" href="${escapeHtml(t.href)}"${t.red ? ' title="Create this page"' : ''}>${escapeHtml(m[2] ?? m[1])}</a>`;
    last = m.index + m[0].length;
  }
  return out + escapeHtml(String(value).slice(last));
}

// Turns stored body HTML into display HTML: resolves Links, hides empty Sections,
// numbers headings and adds a Contents box.
function renderBody(b, body) {
  const t = document.createElement('template');
  t.innerHTML = sanitizeHtml(body);
  for (const a of t.content.querySelectorAll('a.wl')) {
    const target = linkTarget(b, a.getAttribute('data-title') || a.textContent);
    a.setAttribute('href', target.href);
    if (target.red) { a.classList.add('red'); a.title = 'Create this page'; }
  }
  // Hide label lines like "Hair color:" that haven't been filled in, and lists left empty.
  for (const el of t.content.querySelectorAll('li, p')) if (isEmptyLabelLine(el)) el.remove();
  for (const list of t.content.querySelectorAll('ul, ol')) if (!list.textContent.trim()) list.remove();
  // Hide Sections with nothing written under them yet.
  const nodes = [...t.content.childNodes];
  const isEmpty = (n) => (n.nodeType === 3 ? !n.data.trim() : !n.textContent.trim());
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].nodeName !== 'H2') continue;
    let j = i + 1;
    const seg = [];
    while (j < nodes.length && nodes[j].nodeName !== 'H2') seg.push(nodes[j++]);
    if (seg.every(isEmpty)) { nodes[i].remove(); seg.forEach((n) => n.remove()); }
  }
  while (t.content.lastChild && isEmpty(t.content.lastChild)) t.content.lastChild.remove();
  const headings = [...t.content.querySelectorAll('h2, h3')];
  const used = new Set();
  headings.forEach((h) => {
    let id = 'sec-' + (norm(h.textContent).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section');
    while (used.has(id)) id += '-x';
    used.add(id);
    h.id = id;
  });
  const h2s = headings.filter((h) => h.tagName === 'H2');
  if (h2s.length >= 3) {
    const toc = document.createElement('nav');
    toc.className = 'toc';
    let n = 0, sub = 0;
    toc.innerHTML = '<div class="toc-title">Contents</div><ol>' + headings.map((h) => {
      if (h.tagName === 'H2') { n++; sub = 0; return `<li><a href="#" data-jump="${h.id}"><span class="toc-n">${n}</span> ${escapeHtml(h.textContent)}</a></li>`; }
      sub++;
      return `<li class="toc-sub"><a href="#" data-jump="${h.id}"><span class="toc-n">${n}.${sub}</span> ${escapeHtml(h.textContent)}</a></li>`;
    }).join('') + '</ol>';
    h2s[0].before(toc);
  }
  const div = document.createElement('div');
  div.appendChild(t.content);
  return div.innerHTML;
}

function wireJumps(root) {
  root.querySelectorAll('[data-jump]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById(a.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const livePages = (b) => b.pages.filter((p) => !p.deleted_at);

// Relationships on a page, from that page's point of view.
function relsFor(b, page) {
  const out = [];
  for (const rel of b.rels) {
    const mine = rel.a_id === page.id ? 'a' : rel.b_id === page.id ? 'b' : null;
    if (!mine) continue;
    const other = b.pages.find((p) => p.id === (mine === 'a' ? rel.b_id : rel.a_id));
    if (!other || other.deleted_at) continue;
    out.push({ rel, other, side: mine, myLabel: mine === 'a' ? rel.a_label : rel.b_label, theirLabel: mine === 'a' ? rel.b_label : rel.a_label });
  }
  return out.sort((x, y) => x.other.title.localeCompare(y.other.title));
}

function bookNumber(p) {
  const f = (p.fields || []).find((x) => norm(x.label) === 'number in series');
  return String(f?.value || '').trim().slice(0, 4);
}

function card(b, p) {
  const img = store.image(p.portrait_id);
  const mark = p.type === 'book' && bookNumber(p) ? escapeHtml(bookNumber(p)) : monogram(p.title);
  return html`
    <a class="card" href="${S(b.story.id, 'p', p.id)}">
      <div class="card-img">${img ? html`<img src="${img}" alt="" loading="lazy">` : raw(`<span class="monogram">${mark}</span>`)}</div>
      <div class="card-title">${p.title}</div>
    </a>`;
}

// ---------------- Auth ----------------

// Password box with a Show/Hide toggle.
const pwField = (name, label, autocomplete) => html`
  <label>${label}<span class="pw"><input type="password" name="${name}" required minlength="6" autocomplete="${autocomplete}">
    <button type="button" class="pw-toggle" data-pw-toggle aria-label="Show password">Show</button></span></label>`;

function wirePwToggles(root) {
  root.querySelectorAll('[data-pw-toggle]').forEach((btn) => btn.addEventListener('click', () => {
    const input = btn.previousElementSibling;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Hide' : 'Show';
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }));
}

function authCard(inner) {
  return html`<div class="auth"><div class="auth-card">
    <div class="auth-brand"><span class="brand-mark big">S</span><h1>Storydom</h1><p>Fandom for Writers</p></div>
    ${inner}</div></div>`;
}

// Sign in / create account / forgot password.
function viewAuth(mode = 'signin', message = '') {
  applyAccent(null);
  const titles = { signin: 'Sign in', signup: 'Create your account', forgot: 'Reset your password' };
  render(authCard(html`
    <h2 class="auth-title">${titles[mode]}</h2>
    ${message ? html`<div class="notice">${message}</div>` : ''}
    <form class="stack" data-auth>
      <label>Email<input type="email" name="email" required autocomplete="email"></label>
      ${mode === 'signin' ? html`${pwField('password', 'Password', 'current-password')}
        <div class="auth-forgot"><button type="button" class="linkish small" data-mode="forgot">Forgot password?</button></div>` : ''}
      ${mode === 'signup' ? html`${pwField('password', 'Password (at least 6 characters)', 'new-password')}${pwField('confirm', 'Confirm password', 'new-password')}` : ''}
      ${mode === 'forgot' ? html`<p class="muted small">Enter your email and we'll send you a link to choose a new password.</p>` : ''}
      <button class="btn btn-accent wide" type="submit">${{ signin: 'Sign in', signup: 'Create account', forgot: 'Send reset link' }[mode]}</button>
    </form>
    ${CONFIG.googleSignIn && mode !== 'forgot' ? html`<div class="or"><span>or</span></div><button class="btn wide" data-google>Continue with Google</button>` : ''}
    <p class="auth-switch">${mode === 'signin'
      ? html`New here? <button class="linkish" data-mode="signup">Create an account</button>`
      : html`Already have an account? <button class="linkish" data-mode="signin">Sign in</button>`}</p>`));
  wirePwToggles(app);
  app.querySelectorAll('[data-mode]').forEach((el) => el.addEventListener('click', () => viewAuth(el.dataset.mode)));
  app.querySelector('[data-google]')?.addEventListener('click', () => store.signInGoogle().catch((e) => toast(friendlyAuthError(e), 'error')));
  app.querySelector('[data-auth]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const btn = e.target.querySelector('button[type=submit]');
    if (mode === 'signup' && d.password !== d.confirm) return toast("The two passwords don't match.", 'error');
    btn.disabled = true;
    try {
      if (mode === 'forgot') {
        await store.resetPassword(d.email);
        return viewAuth('signin', `If ${d.email} has an account, a reset link is on its way. Open it on this device to choose a new password.`);
      }
      if (mode === 'signin') await store.signIn(d.email, d.password);
      else {
        const r = await store.signUp(d.email, d.password);
        if (r.needsConfirm) return viewAuth('signin', `Almost there: we sent a confirmation link to ${d.email}. Click it, then sign in here.`);
      }
      state.user = await store.currentUser();
      route();
    } catch (err) {
      toast(friendlyAuthError(err), 'error');
      btn.disabled = false;
    }
  });
}

function friendlyAuthError(err) {
  const m = String(err?.message || err);
  if (/invalid login credentials/i.test(m)) return 'That email and password don\'t match an account.';
  if (/email not confirmed/i.test(m)) return 'Please click the confirmation link in your email first.';
  if (/signups? not allowed|signup.*disabled/i.test(m)) return 'New sign-ups are turned off for this Storydom.';
  if (/already registered|already exists/i.test(m)) return 'That email already has an account. Try signing in.';
  if (/rate limit|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.';
  return m;
}

// Choose a new password: after a reset link, or from the Account panel.
function viewSetPassword({ changing = false } = {}) {
  applyAccent(null);
  render(authCard(html`
    <h2 class="auth-title">${changing ? 'Change your password' : 'Choose a new password'}</h2>
    <form class="stack" data-setpw>
      ${pwField('password', 'New password (at least 6 characters)', 'new-password')}
      ${pwField('confirm', 'Confirm new password', 'new-password')}
      <button class="btn btn-accent wide" type="submit">Save new password</button>
    </form>
    ${changing ? html`<p class="auth-switch"><button class="linkish" data-back>Cancel</button></p>` : ''}`));
  wirePwToggles(app);
  app.querySelector('[data-back]')?.addEventListener('click', () => route());
  app.querySelector('[data-setpw]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    if (d.password !== d.confirm) return toast("The two passwords don't match.", 'error');
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await store.updatePassword(d.password);
      state.recovering = false;
      state.user = await store.currentUser();
      toast('Password saved.');
      go('#/');
      route();
    } catch (err) {
      toast(friendlyAuthError(err), 'error');
      btn.disabled = false;
    }
  });
}

// ---------------- Quick jump (Ctrl/Cmd+K) ----------------

function openJump() {
  if (document.querySelector('.jump-backdrop')) return;
  const inStory = parseHash().parts[0] === 's' && state.bundle;
  const b = inStory ? state.bundle : null;
  const wrap = document.createElement('div');
  wrap.className = 'jump-backdrop';
  wrap.innerHTML = String(html`<div class="jump" role="dialog" aria-modal="true" aria-label="Jump to a page">
    <input class="jump-input" placeholder="${b ? `Jump to a page in ${b.story.title}…` : 'Jump to a Story…'}" aria-label="Page name">
    <ul class="jump-list" role="listbox"></ul>
    <div class="jump-foot muted small">↑↓ to move · Enter to open · Esc to close</div></div>`);
  document.body.appendChild(wrap);
  const input = wrap.querySelector('input');
  const list = wrap.querySelector('ul');
  let items = [];
  let index = 0;
  let stories = null;
  const close = () => { wrap.remove(); };
  const draw = async () => {
    const q = norm(input.value);
    if (b) {
      const pages = livePages(b).filter((p) => !q || norm(p.title).includes(q))
        .sort((x, y) => (norm(y.title).startsWith(q) - norm(x.title).startsWith(q)) || x.title.localeCompare(y.title))
        .slice(0, 9)
        .map((p) => ({ label: p.title, sub: PAGE_TYPES[p.type].label, href: S(b.story.id, 'p', p.id) }));
      items = [{ label: `${b.story.title} home`, sub: 'Story', href: S(b.story.id) }].filter((x) => !q || norm(x.label).includes(q)).concat(pages);
      if (q) items.push({ label: `Search for “${input.value.trim()}”`, sub: '', href: S(b.story.id, 'search') + '?q=' + encodeURIComponent(input.value.trim()) });
    } else {
      stories ||= await store.listStories();
      items = [{ label: 'My Stories', sub: '', href: '#/' }, ...stories.map((s) => ({ label: s.title, sub: 'Story', href: S(s.id) }))]
        .filter((x) => !q || norm(x.label).includes(q));
    }
    index = Math.min(index, Math.max(0, items.length - 1));
    list.innerHTML = items.length ? items.map((it, i) => `<li class="${i === index ? 'active' : ''}" data-i="${i}" role="option">
      <span>${escapeHtml(it.label)}</span><span class="muted small">${escapeHtml(it.sub)}</span></li>`).join('')
      : '<li class="muted">Nothing matches.</li>';
  };
  const open = (i) => { const it = items[i]; if (!it) return; close(); go(it.href); };
  input.addEventListener('input', () => { index = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { index = Math.min(items.length - 1, index + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { index = Math.max(0, index - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { open(index); e.preventDefault(); }
    else if (e.key === 'Escape') { close(); e.preventDefault(); }
  });
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('[data-i]'); if (li) { e.preventDefault(); open(+li.dataset.i); } });
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  draw();
  input.focus();
}

// ---------------- Hover previews on links ----------------

function setupPreviews() {
  if (!window.matchMedia?.('(hover: hover)').matches) return;
  let timer = null;
  let current = null;
  let card = null;
  const hide = () => { clearTimeout(timer); card?.remove(); card = null; current = null; };
  document.addEventListener('mouseover', (e) => {
    const a = e.target.closest?.('a.wl:not(.red)');
    if (!a || a === current || !a.closest('#app') || a.closest('.rte-area')) return;
    const m = (a.getAttribute('href') || '').match(/^#\/s\/([^/]+)\/p\/([^/?]+)$/);
    const b = state.bundle;
    if (!m || !b || b.story.id !== decodeURIComponent(m[1])) return;
    const page = b.pages.find((p) => p.id === decodeURIComponent(m[2]));
    if (!page || page.deleted_at) return;
    hide();
    current = a;
    timer = setTimeout(async () => {
      await store.loadImages([page.portrait_id]);
      if (current !== a) return;
      card = buildPreview(b, page);
      document.body.appendChild(card);
      const r = a.getBoundingClientRect();
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      let left = Math.min(r.left, document.documentElement.clientWidth - w - 12);
      let top = r.bottom + 8;
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 8);
      card.style.left = Math.max(8, left) + window.scrollX + 'px';
      card.style.top = top + window.scrollY + 'px';
      card.classList.add('show');
    }, 350);
  });
  document.addEventListener('mouseout', (e) => {
    const a = e.target.closest?.('a.wl');
    if (a && a === current && !a.contains(e.relatedTarget)) hide();
  });
  window.addEventListener('hashchange', hide);
  window.addEventListener('scroll', hide, { passive: true });
}

function buildPreview(b, page) {
  const t = document.createElement('template');
  t.innerHTML = sanitizeHtml(page.body);
  t.content.querySelectorAll('h2, h3').forEach((h) => h.remove());
  const text = htmlToText(t.innerHTML);
  const plain = (v) => String(v).replace(FIELD_LINK_RE, (_m, title, shown) => shown ?? title).replace(/\s*\n\s*/g, ' · ');
  const facts = (page.fields || [])
    .filter((f) => String(f.value || '').trim() && !['full name'].includes(norm(f.label)))
    .slice(0, 3);
  const img = store.image(page.portrait_id);
  const el = document.createElement('div');
  el.className = 'preview-card';
  el.innerHTML = String(html`
    ${img ? html`<img src="${img}" alt="">` : ''}
    <div class="pv-body">
      <div class="kicker">${PAGE_TYPES[page.type].label}</div>
      <div class="pv-title">${page.title}</div>
      ${facts.length ? html`<dl>${facts.map((f) => html`<dt>${f.label}</dt><dd>${plain(f.value)}</dd>`)}</dl>` : ''}
      ${text ? html`<p>${text.length > 200 ? text.slice(0, 200).replace(/\s+\S*$/, '') + '…' : text}</p>` : (facts.length ? '' : html`<p class="muted">Nothing written yet.</p>`)}
    </div>`);
  return el;
}

// ---------------- My Stories ----------------

async function viewStories() {
  const stories = await store.listStories();
  state.hasStories = stories.length > 0;
  await store.loadImages(stories.map((s) => s.header_image_id));
  render(shell(html`
    <div class="wrap">
      <div class="page-head"><div><div class="kicker">Your library</div><h1 class="page-title">My Stories</h1></div>
        <div class="page-tools"><button class="btn btn-accent" data-new-story>+ New Story</button></div></div>
      <form class="panel new-story" data-story-form hidden>
        <h2>New Story</h2>
        <label>Title<input name="title" required placeholder="e.g. The Hollow Creek Series"></label>
        <div class="label">Color</div>
        <div class="swatches">${ACCENT_SWATCHES.map((c, i) => html`
          <label class="swatch" style="--c:${c}"><input type="radio" name="accent" value="${c}" ${i === 0 ? 'checked' : ''}><span></span></label>`)}</div>
        <div class="row-end"><button type="button" class="btn ghost" data-cancel>Cancel</button><button class="btn btn-accent">Create Story</button></div>
      </form>
      ${stories.length ? html`<div class="story-grid">${stories.map((s) => {
        const img = store.image(s.header_image_id);
        const p = accentPalette(s.accent);
        return html`<a class="story-card" href="${S(s.id)}" style="--sc:${p.accent};--sc-on:${p.onAccent}">
          <div class="sc-cover">${img ? html`<img src="${img}" alt="">` : raw(`<span class="sc-mono">${monogram(s.title)}</span>`)}</div>
          <div class="sc-body"><h2>${s.title}</h2><p>Updated ${timeAgo(s.updated_at)}</p></div></a>`;
      })}</div>` : html`<div class="empty-state big"><h2>No Stories yet</h2><p>A Story is one novel or series. Each gets its own wiki of characters, locations and events.</p><button class="btn btn-accent" data-new-story>Create your first Story</button></div>`}
      <section class="panel backup">
        <div><h2>Backup</h2><p>Download every Story as one file to keep somewhere safe. If you ever need it, Import rebuilds them from that file (it adds them as new Stories and never overwrites anything).</p></div>
        <div class="backup-actions">
          <button class="btn" data-export>Export everything</button>
          <label class="btn ghost">Import a backup<input type="file" accept=".json,application/json" hidden data-import></label>
        </div>
        <p class="muted small backup-last">${lastExport() ? `Last exported ${timeAgo(new Date(lastExport()).toISOString())} from this browser.` : 'Not exported from this browser yet.'}</p>
      </section>
      ${demoMode ? '' : html`<section class="panel account">
        <div><h2>Account</h2><p class="muted">Signed in as <b>${state.user?.email || ''}</b></p></div>
        <div class="backup-actions"><button class="btn" data-change-pw>Change password</button><button class="btn ghost" data-signout>Sign out</button></div>
      </section>`}
    </div>`));
  wireShell();
  const form = app.querySelector('[data-story-form]');
  app.querySelectorAll('[data-new-story]').forEach((b) => b.addEventListener('click', () => { form.hidden = false; form.title.focus(); }));
  form.querySelector('[data-cancel]').addEventListener('click', () => { form.hidden = true; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    try {
      const s = await store.createStory({ title: d.title, accent: d.accent });
      go(S(s.id));
    } catch (err) { toast(err.message, 'error'); }
  });
  app.querySelector('[data-export]').addEventListener('click', (e) => doExport(e.target));
  app.querySelector('[data-change-pw]')?.addEventListener('click', () => viewSetPassword({ changing: true }));
  app.querySelector('[data-import]').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const n = await store.importAll(JSON.parse(await file.text()));
      toast(`Imported ${n} ${n === 1 ? 'Story' : 'Stories'}.`);
      viewStories();
    } catch (err) { toast(err instanceof SyntaxError ? "That file isn't a Storydom export." : err.message, 'error'); }
  });
}

// ---------------- Story home ----------------

async function viewHome(b) {
  const pages = livePages(b);
  await store.loadImages(pages.map((p) => p.portrait_id));
  const byType = (t) => sortPages(pages.filter((p) => p.type === t));
  const recent = [...pages].sort((x, y) => y.updated_at.localeCompare(x.updated_at)).slice(0, 8);
  // Red Links: pages mentioned but not written yet.
  const wanted = new Map();
  for (const p of pages) {
    for (const t of pageLinkTitles(p)) {
      if (store.findByTitle(b, t)) continue;
      const display = wanted.get(t)?.display || findDisplayTitle(p, t) || t;
      wanted.set(t, { display, count: (wanted.get(t)?.count || 0) + 1 });
    }
  }
  const block = (type) => {
    const list = byType(type);
    const meta = PAGE_TYPES[type];
    return html`
      <section class="home-block">
        <div class="hb-head"><h2>${meta.plural}</h2><span class="count">${list.length}</span>
          <span class="grow"></span>
          ${list.length > 12 ? html`<a href="${S(b.story.id, 'all', type)}">See all</a>` : ''}
          <a class="btn small" href="${S(b.story.id, 'new') + '?type=' + type}">+ New ${meta.label.toLowerCase()}</a></div>
        ${list.length ? html`<div class="card-grid">${list.slice(0, 12).map((p) => card(b, p))}</div>`
          : html`<p class="muted">No ${meta.plural.toLowerCase()} yet.</p>`}
      </section>`;
  };
  render(shell(html`
    <div class="wrap home">
      <section class="home-hero">
        <h1>Welcome to the <span class="accent-text">${b.story.title}</span> wiki</h1>
        <p class="muted">${count(pages.length, 'page')} · ${count(byType('book').length, 'book')} · ${count(byType('character').length, 'character')} · ${count(byType('location').length, 'location')} · ${count(byType('event').length, 'event')} · ${count(byType('note').length, 'note')}</p>
        <form class="hero-search" data-hero-search><input type="search" name="q" placeholder="Search characters, places, events…"><button class="btn btn-accent">Search</button></form>
      </section>
      <div class="home-grid">
        <div class="home-main">${block('book')}${block('character')}${block('location')}${block('event')}${block('note')}</div>
        <aside class="home-side">
          <section class="side-box"><h3>Recently edited</h3>
            ${recent.length ? html`<ul class="plain">${recent.map((p) => html`<li><a href="${S(b.story.id, 'p', p.id)}">${p.title}</a><span class="muted small"> · ${timeAgo(p.updated_at)}</span></li>`)}</ul>`
              : html`<p class="muted small">Nothing yet. Pages you edit show up here.</p>`}
          </section>
          <section class="side-box"><h3>Pages to write</h3>
            ${wanted.size ? html`<p class="muted small">Linked to, but not written yet.</p><ul class="plain">${[...wanted.values()].sort((x, y) => y.count - x.count).slice(0, 12).map((w) =>
              html`<li><a class="wl red" href="${S(b.story.id, 'new') + '?title=' + encodeURIComponent(w.display)}">${w.display}</a>${w.count > 1 ? html`<span class="muted small"> · ${w.count} pages</span>` : ''}</li>`)}</ul>`
              : html`<p class="muted small">Type [[ while editing to link pages. Links to pages that don't exist yet appear here.</p>`}
          </section>
        </aside>
      </div>
    </div>`, b, 'home'));
  wireShell();
  app.querySelector('[data-hero-search]').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = e.target.q.value.trim();
    if (q) go(S(b.story.id, 'search') + '?q=' + encodeURIComponent(q));
  });
}

// Original capitalisation of a linked title, for display.
function findDisplayTitle(page, normTitle) {
  const t = document.createElement('template');
  t.innerHTML = page.body || '';
  for (const a of t.content.querySelectorAll('a.wl')) if (norm(a.getAttribute('data-title')) === normTitle) return a.getAttribute('data-title').trim();
  for (const f of page.fields || []) for (const m of String(f.value).matchAll(FIELD_LINK_RE)) if (norm(m[1]) === normTitle) return m[1].trim();
  return null;
}

// ---------------- Category ----------------

async function viewCategory(b, type) {
  const meta = PAGE_TYPES[type];
  if (!meta) return notFound('That page could not be found.');
  const list = sortPages(livePages(b).filter((p) => p.type === type));
  await store.loadImages(list.map((p) => p.portrait_id));
  render(shell(html`
    <div class="wrap">
      <div class="page-head"><div><div class="kicker">${b.story.title}</div><h1 class="page-title">${meta.plural}</h1></div>
        <div class="page-tools"><a class="btn btn-accent" href="${S(b.story.id, 'new') + '?type=' + type}">+ New ${meta.label.toLowerCase()}</a></div></div>
      ${list.length ? html`<div class="card-grid roomy">${list.map((p) => card(b, p))}</div>`
        : html`<div class="empty-state"><p>No ${meta.plural.toLowerCase()} yet.</p></div>`}
    </div>`, b, 'all/' + type));
  wireShell();
}

// ---------------- Page view ----------------

async function viewPage(b, page) {
  const rels = page.type === 'character' ? relsFor(b, page) : [];
  const fields = (page.fields || []).filter((f) => String(f.value || '').trim());
  const img = store.image(page.portrait_id);
  const showBox = img || fields.length || rels.length;
  const groups = new Map();
  for (const r of rels) {
    const label = r.myLabel?.trim() || 'Related to';
    const k = norm(label);
    if (!groups.has(k)) groups.set(k, { label, items: [] });
    groups.get(k).items.push(r.other);
  }
  const mentioned = livePages(b)
    .filter((p) => p.id !== page.id && pageLinkTitles(p).has(norm(page.title)))
    .sort((x, y) => x.title.localeCompare(y.title));
  const bodyHtml = renderBody(b, page.body);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  // A Book's cast: who is new in it (First appearance) and who returns (Appears in).
  let cast = null;
  if (page.type === 'book') {
    const t = norm(page.title);
    const chars = sortPages(livePages(b).filter((p) => p.type === 'character'));
    const fresh = chars.filter((p) => fieldLinkTitles(p, isFirstAppearance).has(t));
    const returning = chars.filter((p) => !fresh.includes(p) && fieldLinkTitles(p, isAppearsIn).has(t));
    if (fresh.length || returning.length) cast = { fresh, returning };
    await store.loadImages([...fresh, ...returning].map((p) => p.portrait_id));
  }

  render(shell(html`
    <div class="wrap">
      <div class="page-head">
        <div><div class="kicker"><a href="${S(b.story.id, 'all', page.type)}">${PAGE_TYPES[page.type].plural}</a></div>
          <h1 class="page-title">${page.title}</h1></div>
        <div class="page-tools">
          <a class="btn btn-accent" href="${S(b.story.id, 'p', page.id, 'edit')}">Edit</a>
          <a class="btn ghost" href="${S(b.story.id, 'p', page.id, 'history')}">History</a>
          <button class="btn ghost danger" data-delete>Delete</button>
        </div>
      </div>
      <article class="article">
        ${showBox ? html`
          <aside class="infobox">
            <div class="ib-title">${page.title}</div>
            ${img ? html`<figure class="ib-image"><img src="${img}" alt="${page.title}"></figure>` : ''}
            ${fields.length ? html`<div class="ib-rows">${fields.map((f) => html`
              <div class="ib-row"><div class="ib-label">${f.label}</div><div class="ib-value">${raw(renderFieldValue(b, f.value, f.label))}</div></div>`)}</div>` : ''}
            ${groups.size ? html`<div class="ib-section">Relationships</div><div class="ib-rows">${[...groups.values()].map((g) => html`
              <div class="ib-row"><div class="ib-label">${cap(g.label)}</div><div class="ib-value">${g.items.map((o, i) => html`${i ? ', ' : ''}<a class="wl" href="${S(b.story.id, 'p', o.id)}">${o.title}</a>`)}</div></div>`)}</div>` : ''}
          </aside>` : ''}
        <div class="prose">${bodyHtml ? raw(bodyHtml)
          : html`<p class="muted empty-body">Nothing written here yet. <a href="${S(b.story.id, 'p', page.id, 'edit')}">Start writing</a>.</p>`}</div>
        ${cast ? html`<section class="cast"><h2>Cast</h2>
          ${cast.fresh.length ? html`<h3>New in this book</h3><div class="card-grid">${cast.fresh.map((p) => card(b, p))}</div>` : ''}
          ${cast.returning.length ? html`<h3>Also appearing</h3><div class="card-grid">${cast.returning.map((p) => card(b, p))}</div>` : ''}
          <p class="muted small">From each character's First appearance and Appears in fields.</p></section>` : ''}
      </article>
      <section class="mentioned">
        <h2>Mentioned on</h2>
        ${mentioned.length ? html`<div class="chips">${mentioned.map((p) => html`<a class="chip" href="${S(b.story.id, 'p', p.id)}"><span class="chip-type">${PAGE_TYPES[p.type].label}</span>${p.title}</a>`)}</div>`
          : html`<p class="muted small">No other pages link here yet.</p>`}
      </section>
      <p class="page-foot muted small">Last edited ${formatDate(page.updated_at, true)}</p>
    </div>`, b, ''));
  wireShell();
  wireJumps(app);
  app.querySelector('[data-delete]').addEventListener('click', async () => {
    if (!(await ask(`Move “${page.title}” to the Trash? You can restore it for 30 days.`, { ok: 'Move to Trash', danger: true }))) return;
    try {
      await store.trashPage(page);
      toast(`“${page.title}” moved to the Trash.`);
      go(S(b.story.id));
    } catch (e) { toast(e.message, 'error'); }
  });
}

// ---------------- New page ----------------

function viewNew(b, query) {
  const type = PAGE_TYPES[query.type] ? query.type : 'character';
  const desc = { book: 'One book in the series. Starts with a Synopsis section and its number in the series.', character: 'A person (or creature) in your story. Starts with an infobox and Appearance, Personality and Backstory sections.', location: 'A place: a town, a house, a school, a room.', event: 'Something that happens: a fight, a party, a death, a turning point.', note: 'Anything else: a faction, an important object, a theme, a rule of your world, a plot hole to fix.' };
  render(shell(html`
    <div class="narrow">
      <h1 class="page-title">Create a page</h1>
      ${query.title ? html`<p class="muted">Nothing called “${query.title}” exists yet. Pick what kind of page it is.</p>` : ''}
      <form class="stack" data-new>
        <div class="type-picker">${Object.entries(PAGE_TYPES).map(([k, m]) => html`
          <label class="type-opt"><input type="radio" name="type" value="${k}" ${k === type ? 'checked' : ''}>
            <span><b>${m.label}</b><small>${desc[k]}</small></span></label>`)}</div>
        <label>Title<input name="title" required value="${query.title || ''}" placeholder="e.g. Mara Quinn"></label>
        <div class="row-end"><a class="btn ghost" href="${S(b.story.id)}">Cancel</a><button class="btn btn-accent">Create page</button></div>
      </form>
    </div>`, b, ''));
  wireShell();
  const form = app.querySelector('[data-new]');
  if (!query.title) form.title.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    try {
      const page = await store.createPage(b, store.newPageData(d.type, d.title.trim()));
      go(S(b.story.id, 'p', page.id, 'edit'));
    } catch (err) { toast(err.message, 'error'); }
  });
}

// ---------------- Edit ----------------

function viewEdit(b, page) {
  const draft = {
    fields: structuredClone(page.fields || []),
    portrait_id: page.portrait_id,
    rels: relsFor(b, page).map((r) => ({ rel: r.rel, side: r.side, otherId: r.other.id, otherTitle: r.other.title, mine: r.myLabel, theirs: r.theirLabel })),
    removed: [],
  };
  const typeOptions = Object.entries(PAGE_TYPES).map(([k, m]) => html`<option value="${k}" ${k === page.type ? 'selected' : ''}>${m.label}</option>`);

  render(shell(html`
    <form class="edit" data-edit autocomplete="off">
      <div class="edit-bar"><div class="edit-bar-inner">
        <span class="muted">Editing <b>${page.title}</b></span>
        <span class="grow"></span>
        <a class="btn ghost" href="${S(b.story.id, 'p', page.id)}">Cancel</a>
        <button class="btn btn-accent" type="submit">Save</button>
      </div></div>
      <div class="wrap edit-grid">
        <div class="edit-main">
          <input class="title-input" name="title" value="${page.title}" required aria-label="Page title">
          <div class="rte">
            <div class="rte-toolbar">
              <select data-block aria-label="Text style"><option value="p">Paragraph</option><option value="h2">Section heading</option><option value="h3">Subheading</option></select>
              <span class="sep"></span>
              <button type="button" data-cmd="bold" title="Bold (Ctrl+B)"><b>B</b></button>
              <button type="button" data-cmd="italic" title="Italic (Ctrl+I)"><i>I</i></button>
              <button type="button" data-cmd="underline" title="Underline (Ctrl+U)"><u>U</u></button>
              <span class="sep"></span>
              <button type="button" data-cmd="insertUnorderedList" title="Bulleted list">• List</button>
              <button type="button" data-cmd="insertOrderedList" title="Numbered list">1. List</button>
              <button type="button" data-action="quote" title="Quote">“ Quote</button>
              <span class="sep"></span>
              <button type="button" data-action="link" title="Link to a page (or type [[)">🔗 Link</button>
              <button type="button" data-action="unlink" title="Remove link">Unlink</button>
            </div>
            <div class="rte-area prose" contenteditable="true" spellcheck="true"></div>
          </div>
          <p class="hint">Tip: type <kbd>[[</kbd> to link to another page. Ctrl+S saves.</p>
        </div>
        <aside class="edit-side">
          <div class="panel"><h3>Page type</h3><select name="type">${typeOptions}</select></div>
          <div class="panel"><h3>Image</h3><div data-img></div></div>
          <div class="panel"><h3>Infobox fields</h3><p class="hint">Press Enter for a new line in a value. Type <kbd>[[</kbd> to link.</p><div data-fields class="fields"></div>
            <button type="button" class="btn small" data-add-field>+ Add field</button></div>
          <div class="panel" data-rel-panel><h3>Relationships</h3><div data-rels></div>
            <div class="rel-add"><input data-rel-input placeholder="Add a character by name…" aria-label="Add a relationship"></div></div>
        </aside>
      </div>
    </form>`, b, ''));
  wireShell();

  const form = app.querySelector('[data-edit]');
  const markDirty = () => { state.dirty = true; };
  form.addEventListener('input', markDirty);
  const pagesForLinks = () => livePages(b);
  const editor = mountBodyEditor(form.querySelector('.rte'), { initialHtml: page.body, getPages: pagesForLinks, onChange: markDirty });

  // Image
  const imgSlot = form.querySelector('[data-img]');
  const drawImg = () => {
    const src = store.image(draft.portrait_id);
    imgSlot.innerHTML = String(html`
      ${src ? html`<img class="img-preview" src="${src}" alt="">` : html`<p class="muted small">No image. It's optional.</p>`}
      <div class="row">
        <label class="btn small">${src ? 'Change' : 'Add image'}<input type="file" accept="image/*" hidden data-file></label>
        ${src ? html`<button type="button" class="btn small ghost" data-remove-img>Remove</button>` : ''}
      </div>`);
    imgSlot.querySelector('[data-file]').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        draft.portrait_id = await store.saveImage(await resizeImage(f));
        markDirty(); drawImg();
      } catch (err) { toast(err.message, 'error'); }
    });
    imgSlot.querySelector('[data-remove-img]')?.addEventListener('click', () => { draft.portrait_id = null; markDirty(); drawImg(); });
  };
  drawImg();

  // Fields
  const fieldsEl = form.querySelector('[data-fields]');
  const drawFields = () => {
    fieldsEl.innerHTML = String(html`${draft.fields.map((f, i) => html`
      <div class="field-row" data-i="${i}">
        <input class="f-label" value="${f.label}" placeholder="Label" aria-label="Field label">
        <textarea class="f-value" rows="1" placeholder="Value" aria-label="${f.label || 'Field'} value">${f.value}</textarea>
        <button type="button" class="icon-btn" data-remove-field title="Remove field" aria-label="Remove field">×</button>
      </div>`)}`);
    fieldsEl.querySelectorAll('.field-row').forEach((row) => {
      const i = +row.dataset.i;
      const label = row.querySelector('.f-label');
      const value = row.querySelector('.f-value');
      // Values can run over several lines (Enter adds a line), e.g. an age per book.
      const grow = () => { value.style.height = 'auto'; value.style.height = value.scrollHeight + 2 + 'px'; };
      grow();
      label.addEventListener('input', () => { draft.fields[i].label = label.value; });
      value.addEventListener('input', () => { draft.fields[i].value = value.value; grow(); });
      const sync = () => { draft.fields[i].value = value.value; grow(); markDirty(); };
      const books = () => livePages(b).filter((p) => p.type === 'book');
      if (isFirstAppearance(draft.fields[i].label)) {
        value.placeholder = 'Pick a book';
        attachBookPicker(value, books, sync);
      } else if (isAppearsIn(draft.fields[i].label)) {
        value.placeholder = 'Pick books';
        attachBookPicker(value, books, sync, { multiple: true });
      } else attachFieldLinking(value, pagesForLinks, sync);
      row.querySelector('[data-remove-field]').addEventListener('click', () => { draft.fields.splice(i, 1); markDirty(); drawFields(); });
    });
  };
  drawFields();
  form.querySelector('[data-add-field]').addEventListener('click', () => {
    draft.fields.push({ label: '', value: '' });
    markDirty(); drawFields();
    fieldsEl.querySelector('.field-row:last-child .f-label').focus();
  });

  // Relationships
  const relPanel = form.querySelector('[data-rel-panel]');
  const relsEl = form.querySelector('[data-rels]');
  const myName = () => form.title.value.trim() || 'This character';
  const drawRels = () => {
    relsEl.innerHTML = String(html`${draft.rels.length ? draft.rels.map((r, i) => html`
      <div class="rel-row" data-i="${i}">
        <div class="rel-head"><b>${r.otherTitle}</b>${r.otherId ? '' : html` <span class="tag">new page</span>`}
          <button type="button" class="icon-btn" data-remove-rel title="Remove relationship" aria-label="Remove relationship with ${r.otherTitle}">×</button></div>
        <label class="rel-line">${r.otherTitle} is ${myName()}'s <input data-k="mine" value="${r.mine}" placeholder="e.g. boyfriend"></label>
        <label class="rel-line">${myName()} is ${r.otherTitle}'s <input data-k="theirs" value="${r.theirs}" placeholder="e.g. girlfriend"></label>
      </div>`) : html`<p class="muted small">None yet.</p>`}`);
    relsEl.querySelectorAll('.rel-row').forEach((row) => {
      const r = draft.rels[+row.dataset.i];
      row.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', () => { r[inp.dataset.k] = inp.value; }));
      row.querySelector('[data-remove-rel]').addEventListener('click', () => {
        if (r.rel) draft.removed.push(r.rel);
        draft.rels.splice(+row.dataset.i, 1);
        markDirty(); drawRels();
      });
    });
  };
  drawRels();
  form.title.addEventListener('change', drawRels);
  const relInput = form.querySelector('[data-rel-input]');
  const relCandidates = () => livePages(b).filter((p) => p.type === 'character' && p.id !== page.id && !draft.rels.some((r) => r.otherId === p.id));
  attachPagePicker(relInput, relCandidates, (it) => {
    const existing = store.findByTitle(b, it.value);
    if (existing && (existing.id === page.id || draft.rels.some((r) => r.otherId === existing.id))) { relInput.value = ''; return; }
    if (existing && existing.type !== 'character') { toast(`“${existing.title}” is a ${PAGE_TYPES[existing.type].label.toLowerCase()}, not a character.`, 'error'); return; }
    draft.rels.push({ rel: null, otherId: existing?.id || null, otherTitle: existing?.title || it.value, mine: '', theirs: '' });
    relInput.value = '';
    markDirty(); drawRels();
    relsEl.querySelector('.rel-row:last-child input')?.focus();
  });
  const syncType = () => { relPanel.hidden = form.type.value !== 'character'; };
  form.type.addEventListener('change', syncType);
  syncType();

  form.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); form.requestSubmit(); }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      const fields = draft.fields
        .map((f) => ({ label: f.label.trim(), value: f.value.trim() }))
        .filter((f) => f.label || f.value);
      await store.savePage(b, page, {
        title: form.title.value, type: form.type.value, fields, body: editor.getHtml(), portrait_id: draft.portrait_id,
      });
      for (const rel of draft.removed) await store.deleteRel(b, rel);
      if (page.type === 'character') {
        for (const r of draft.rels) {
          const mine = r.mine.trim();
          const theirs = r.theirs.trim();
          if (r.rel) {
            const patch = r.side === 'a' ? { a_label: mine, b_label: theirs } : { b_label: mine, a_label: theirs };
            if (patch.a_label !== r.rel.a_label || patch.b_label !== r.rel.b_label) await store.updateRel(r.rel, patch);
          } else {
            let otherId = r.otherId || store.findByTitle(b, r.otherTitle)?.id;
            if (!otherId) otherId = (await store.createPage(b, store.newPageData('character', r.otherTitle))).id;
            await store.createRel(b, { a_id: page.id, b_id: otherId, a_label: mine, b_label: theirs });
          }
        }
      }
      state.dirty = false;
      toast('Saved.');
      go(S(b.story.id, 'p', page.id));
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
      btn.textContent = 'Save';
    }
  });
}

// ---------------- History ----------------

async function viewHistory(b, page, versionId) {
  const versions = await store.listVersions(page.id);
  const v = versions.find((x) => x.id === versionId) || versions[0];
  if (v) await store.loadImages([v.portrait_id]);
  const isCurrent = v && v.id === versions[0]?.id && !page.deleted_at;
  const fields = (v?.fields || []).filter((f) => String(f.value || '').trim());
  render(shell(html`
    <div class="wrap">
      <div class="page-head"><div><div class="kicker"><a href="${S(b.story.id, 'p', page.id)}">${page.title}</a></div><h1 class="page-title">History</h1></div></div>
      <div class="history">
        <ol class="versions">${versions.map((x, i) => html`
          <li class="${x.id === v?.id ? 'on' : ''}"><a href="${S(b.story.id, 'p', page.id, 'history') + '?v=' + x.id}">
            ${formatDate(x.created_at, true)}${i === 0 ? html` <span class="tag">current</span>` : ''}
            ${x.title !== page.title ? html`<span class="muted small"> as “${x.title}”</span>` : ''}</a></li>`)}</ol>
        <div class="version-view">
          ${v ? html`
            <div class="version-bar">
              <span>${isCurrent ? 'This is the current version.' : html`Viewing the version from <b>${formatDate(v.created_at, true)}</b>.`}</span>
              ${isCurrent ? '' : html`<button class="btn btn-accent" data-restore>Restore this version</button>`}
            </div>
            <article class="article">
              ${store.image(v.portrait_id) || fields.length ? html`<aside class="infobox"><div class="ib-title">${v.title}</div>
                ${store.image(v.portrait_id) ? html`<figure class="ib-image"><img src="${store.image(v.portrait_id)}" alt=""></figure>` : ''}
                <div class="ib-rows">${fields.map((f) => html`<div class="ib-row"><div class="ib-label">${f.label}</div><div class="ib-value">${raw(renderFieldValue(b, f.value, f.label))}</div></div>`)}</div></aside>` : ''}
              <h2 class="version-title">${v.title}</h2>
              <div class="prose">${raw(renderBody(b, v.body))}</div>
            </article>` : html`<p class="muted">No saved versions.</p>`}
        </div>
      </div>
    </div>`, b, ''));
  wireShell();
  wireJumps(app);
  app.querySelector('[data-restore]')?.addEventListener('click', async () => {
    if (!(await ask('Replace the current page with this version? The current version stays in History.', { ok: 'Restore this version' }))) return;
    try {
      await store.savePage(b, page, { title: v.title, type: v.type, fields: v.fields, body: v.body, portrait_id: v.portrait_id });
      toast('Version restored.');
      go(S(b.story.id, 'p', page.id));
    } catch (e) { toast(e.message, 'error'); }
  });
}

// ---------------- Trash ----------------

function viewTrash(b) {
  const trashed = b.pages.filter((p) => p.deleted_at).sort((x, y) => y.deleted_at.localeCompare(x.deleted_at));
  const daysLeft = (p) => Math.max(0, 30 - Math.floor((Date.now() - new Date(p.deleted_at).getTime()) / 86400000));
  render(shell(html`
    <div class="narrow">
      <h1 class="page-title">Trash</h1>
      <p class="muted">Deleted pages stay here for 30 days, then they're removed for good.</p>
      ${trashed.length ? html`<ul class="trash-list">${trashed.map((p) => html`
        <li data-id="${p.id}"><div><b>${p.title}</b> <span class="muted small">${PAGE_TYPES[p.type].label} · deleted ${timeAgo(p.deleted_at)} · ${daysLeft(p)} days left</span></div>
          <div class="row"><button class="btn small" data-restore>Restore</button><button class="btn small ghost danger" data-purge>Delete forever</button></div></li>`)}</ul>`
        : html`<div class="empty-state"><p>The Trash is empty.</p></div>`}
    </div>`, b, 'trash'));
  wireShell();
  app.querySelectorAll('.trash-list li').forEach((li) => {
    const page = b.pages.find((p) => p.id === li.dataset.id);
    li.querySelector('[data-restore]').addEventListener('click', async () => {
      try {
        await store.restorePage(b, page);
        toast(`Restored “${page.title}”.`);
        viewTrash(b);
      } catch (e) { toast(e.message, 'error'); }
    });
    li.querySelector('[data-purge]').addEventListener('click', async () => {
      if (!(await ask(`Delete “${page.title}” forever? This can't be undone.`, { ok: 'Delete forever', danger: true }))) return;
      try { await store.purgePage(b, page); viewTrash(b); } catch (e) { toast(e.message, 'error'); }
    });
  });
}

// ---------------- Search ----------------

function viewSearch(b, q) {
  const nq = norm(q);
  const pages = livePages(b);
  const titleHits = pages.filter((p) => norm(p.title).includes(nq)).sort((x, y) => (norm(y.title).startsWith(nq) - norm(x.title).startsWith(nq)) || x.title.localeCompare(y.title));
  const textHits = [];
  for (const p of pages) {
    if (titleHits.includes(p)) continue;
    const text = htmlToText(p.body) + ' ' + (p.fields || []).map((f) => `${f.label}: ${f.value}`).join(' · ');
    const i = text.toLowerCase().indexOf(nq);
    if (i >= 0) textHits.push({ p, text, i });
  }
  const snippet = ({ text, i }) => {
    const start = Math.max(0, i - 60);
    const before = (start ? '…' : '') + text.slice(start, i);
    const match = text.slice(i, i + q.length);
    const after = text.slice(i + q.length, i + q.length + 90) + (i + q.length + 90 < text.length ? '…' : '');
    return html`${before}<mark>${match}</mark>${after}`;
  };
  const result = (p, extra) => html`<li><a class="result-title" href="${S(b.story.id, 'p', p.id)}">${p.title}</a> <span class="tag">${PAGE_TYPES[p.type].label}</span>${extra ? html`<p class="snippet">${extra}</p>` : ''}</li>`;
  render(shell(html`
    <div class="narrow">
      <h1 class="page-title">Search</h1>
      <form class="hero-search" data-s><input type="search" name="q" value="${q}" placeholder="Search…"><button class="btn btn-accent">Search</button></form>
      ${q ? html`
        ${titleHits.length + textHits.length ? html`<ul class="results">${titleHits.map((p) => result(p))}${textHits.map((h) => result(h.p, snippet(h)))}</ul>`
          : html`<div class="empty-state"><p>Nothing matches “${q}”.</p><a class="btn" href="${S(b.story.id, 'new') + '?title=' + encodeURIComponent(q)}">Create a page called “${q}”</a></div>`}` : ''}
    </div>`, b, ''));
  wireShell();
  app.querySelector('[data-s]').addEventListener('submit', (e) => {
    e.preventDefault();
    go(S(b.story.id, 'search') + '?q=' + encodeURIComponent(e.target.q.value.trim()));
  });
}

// ---------------- Story settings ----------------

function viewSettings(b) {
  const s = b.story;
  let headerId = s.header_image_id;
  render(shell(html`
    <div class="narrow">
      <h1 class="page-title">Story settings</h1>
      <form class="stack panel" data-settings>
        <label>Title<input name="title" required value="${s.title}"></label>
        <div><div class="label">Color</div>
          <div class="swatches">${ACCENT_SWATCHES.map((c) => html`<label class="swatch" style="--c:${c}"><input type="radio" name="accent" value="${c}" ${c === s.accent ? 'checked' : ''}><span></span></label>`)}
            <label class="custom-color" title="Pick any color"><input type="color" name="custom" value="${s.accent}"> Custom</label></div></div>
        <div><div class="label">Header image <span class="muted small">(optional, shown behind the Story's title)</span></div><div data-header></div></div>
        <div class="row-end"><button class="btn btn-accent">Save settings</button></div>
      </form>
      <section class="panel danger-zone">
        <h2>Delete this Story</h2>
        <p>This deletes the Story and every page in it, for good. Export a backup first from My Stories if you might want it back.</p>
        <form class="row" data-delete-story><input name="confirm" placeholder="Type the Story's title to confirm" aria-label="Type the Story title to confirm"><button class="btn danger">Delete Story</button></form>
      </section>
    </div>`, b, 'settings'));
  wireShell();
  const form = app.querySelector('[data-settings]');
  const slot = form.querySelector('[data-header]');
  const draw = () => {
    const src = store.image(headerId);
    slot.innerHTML = String(html`${src ? html`<img class="header-preview" src="${src}" alt="">` : ''}
      <div class="row"><label class="btn small">${src ? 'Change' : 'Add header image'}<input type="file" accept="image/*" hidden></label>
      ${src ? html`<button type="button" class="btn small ghost" data-rm>Remove</button>` : ''}</div>`);
    slot.querySelector('input').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { headerId = await store.saveImage(await resizeImage(f, 1600, 0.82)); draw(); } catch (err) { toast(err.message, 'error'); }
    });
    slot.querySelector('[data-rm]')?.addEventListener('click', () => { headerId = null; draw(); });
  };
  draw();
  form.custom.addEventListener('input', () => form.querySelectorAll('input[name=accent]').forEach((r) => { r.checked = false; }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const picked = form.querySelector('input[name=accent]:checked')?.value || form.custom.value;
    try {
      await store.updateStory(s, { title: form.title.value.trim(), accent: picked, header_image_id: headerId });
      toast('Settings saved.');
      route();
    } catch (err) { toast(err.message, 'error'); }
  });
  app.querySelector('[data-delete-story]').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.target.confirm.value.trim() !== s.title) return toast("The title you typed doesn't match.", 'error');
    try {
      await store.deleteStory(s.id);
      state.bundle = null;
      toast('Story deleted.');
      go('#/');
    } catch (err) { toast(err.message, 'error'); }
  });
}

boot();
