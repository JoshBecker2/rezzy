import { ApiError, api, setUnauthorizedHandler } from './api.js';
import * as auth from './auth.js';
import { clear, h } from './dom.js';
import { isDialogOpen } from './ui.js';
import { homeView } from './views/home.js';
import { loginView } from './views/login.js';
import { settingsView } from './views/settings.js';
import { tablesView } from './views/tables.js';

const root = document.getElementById('app');

/** Shared app state handed to every view. */
const ctx = {
  me: null,
  restaurant: null,
  now: { date: '', time: '' },
  upcoming: [],
  listeners: new Set(),
  can: (action) => Boolean(ctx.me?.can?.[action]),
  subscribe(fn) {
    ctx.listeners.add(fn);
    return () => ctx.listeners.delete(fn);
  },
  /** Refetch upcoming reservations (Home data + the conflict badge) and tell subscribers. */
  async reload({ notify = true } = {}) {
    if (!ctx.can('reservation:read')) return;
    try {
      const out = await api('GET', '/api/reservations');
      ctx.upcoming = out.reservations;
      ctx.now = out.now;
      paintBadge();
      if (notify) for (const fn of [...ctx.listeners]) fn();
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401) console.warn('Reload failed', err.message);
    }
  },
};

let current = null; // { destroy }
let refreshTimer = null;
let started = false;

/* -------------------------------- shell -------------------------------- */

const TABS = [
  { id: 'home', label: 'Home' },
  { id: 'tables', label: 'Tables' },
  { id: 'settings', label: 'Settings' },
];

function paintBadge() {
  const badge = document.getElementById('tables-badge');
  if (!badge) return;
  // Reservations still to come today, by the restaurant's clock (ctx.now comes from the server).
  const n = ctx.upcoming.filter((r) => r.date === ctx.now.date && r.start >= ctx.now.time).length;
  badge.textContent = String(n);
  badge.classList.toggle('hidden', n === 0);
  badge.setAttribute('aria-label', `${n} reservation${n === 1 ? '' : 's'} still to come today`);
}

function buildShell() {
  clear(root);
  const main = h('div', { id: 'main' });
  const nav = h(
    'nav',
    { class: 'tabbar', 'aria-label': 'Main' },
    h(
      'div',
      { class: 'tabbar-inner' },
      TABS.map((t) =>
        h(
          'a',
          { class: 'tab', href: `#/${t.id}`, 'data-tab': t.id },
          h(
            'span',
            { class: 'tab-text' },
            h('span', { class: 'tab-label' }, t.label),
            t.id === 'tables' ? h('span', { id: 'tables-badge', class: 'badge hidden' }, '0') : null,
          ),
        ),
      ),
    ),
  );
  root.append(main, nav);
  return main;
}

function route() {
  if (!ctx.me) return;
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const id = TABS.some((t) => t.id === path) ? path : 'home';

  for (const a of document.querySelectorAll('.tab')) {
    if (a.dataset.tab === id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }

  current?.destroy();
  const mount = document.getElementById('main');
  clear(mount);
  const views = {
    home: () => homeView(ctx),
    tables: () => tablesView(ctx, new URLSearchParams(query)),
    settings: () => settingsView(ctx, { onSignOut: showLogin }),
  };
  current = views[id]();
  mount.append(current.el);
  window.scrollTo(0, 0);
}

/* -------------------------------- screens ------------------------------- */

function stopRefreshing() {
  clearInterval(refreshTimer);
  refreshTimer = null;
}

function showLogin(notice) {
  current?.destroy();
  current = null;
  stopRefreshing();
  started = false;
  ctx.me = null;
  ctx.upcoming = [];
  clear(root);
  root.append(loginView({ onSignedIn: startApp, notice }));
}

function showFatal(message, retry) {
  clear(root);
  root.append(
    h(
      'main',
      { class: 'login' },
      h('h1', {}, 'Rezzy'),
      h('p', { class: 'msg msg-error', role: 'alert' }, message),
      h('button', { type: 'button', class: 'btn-primary', onClick: retry }, 'Try again'),
      h('button', { type: 'button', onClick: async () => { await auth.signOut(); showLogin(); } }, 'Sign out'),
    ),
  );
}

async function startApp() {
  try {
    const me = await api('GET', '/api/me');
    ctx.me = me;
    ctx.restaurant = me.restaurant;
    ctx.now = me.now;
  } catch (err) {
    if (err.status === 401) {
      await auth.signOut();
      return showLogin(started ? 'Your session ended. Please sign in again.' : undefined);
    }
    return showFatal(err.message ?? 'Could not load your account.', startApp);
  }

  buildShell();
  started = true;
  await ctx.reload({ notify: false });
  route();

  // Keep the shared book fresh for everyone: on a timer, and when the app returns to the foreground.
  stopRefreshing();
  const tick = () => {
    if (!document.hidden && started && !isDialogOpen()) ctx.reload();
  };
  refreshTimer = setInterval(tick, 45_000);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && started && !isDialogOpen()) ctx.reload();
});
window.addEventListener('hashchange', route);

setUnauthorizedHandler(() => {
  if (!started) return;
  auth.signOut().finally(() => showLogin('Your session ended. Please sign in again.'));
});

/* --------------------------------- boot --------------------------------- */

async function boot() {
  try {
    await auth.loadConfig();
  } catch {
    return showFatal('The app is not configured yet (missing config).', boot);
  }

  if ('serviceWorker' in navigator && !auth.isDev()) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  try {
    if (await auth.restore()) return startApp();
  } catch {
    return showFatal("Can't reach the server. Check your connection.", boot);
  }
  showLogin();
}

boot();
