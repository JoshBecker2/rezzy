import { h } from './dom.js';
import { fmtDate } from './format.js';
import { icon } from './icons.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`; // m is 1-12

/**
 * A compact single-day calendar popover (replaces the full-screen native date input).
 *
 * Nothing is filled in until a day is tapped. "Reset" clears the choice and closes it.
 * The popover is positioned against the nearest positioned ancestor (the toolbar card),
 * so it opens under the controls instead of taking over the screen.
 *
 *   today():  the restaurant's "today" as YYYY-MM-DD (sets the starting month, outlines today)
 *   marked(): Set of YYYY-MM-DD that have reservations (shown with a dot)
 *   onChange(value): '' when reset, otherwise YYYY-MM-DD
 */
export function dayPicker({ today, marked = () => new Set(), onChange }) {
  let value = '';
  let open = false;
  let view = { y: 0, m: 1 }; // month on show

  const label = h('span', {}, 'Any day');
  const trigger = h(
    'button',
    { type: 'button', class: 'field-btn', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': 'Show a single day' },
    label,
  );
  const monthTitle = h('strong', { 'aria-live': 'polite' });
  const grid = h('div', { class: 'cal-grid', role: 'grid' });
  const prev = h('button', { type: 'button', class: 'cal-nav', 'aria-label': 'Previous month', onClick: () => shift(-1) }, icon('chevronLeft'));
  const next = h('button', { type: 'button', class: 'cal-nav', 'aria-label': 'Next month', onClick: () => shift(1) }, icon('chevronRight'));
  const reset = h('button', { type: 'button', class: 'btn-small', onClick: () => choose('') }, 'Reset');
  const popover = h(
    'div',
    { class: 'cal hidden', role: 'dialog', 'aria-label': 'Choose a day' },
    h('div', { class: 'cal-head' }, prev, monthTitle, next),
    h('div', { class: 'cal-week', 'aria-hidden': 'true' }, WEEKDAYS.map((d) => h('span', {}, d))),
    grid,
    h('div', { class: 'cal-foot' }, reset),
  );

  function shift(delta) {
    const idx = view.y * 12 + (view.m - 1) + delta;
    view = { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
    paint();
  }

  function paint() {
    monthTitle.textContent = `${MONTHS[view.m - 1]} ${view.y}`;
    const first = new Date(Date.UTC(view.y, view.m - 1, 1));
    const lead = first.getUTCDay();
    const days = new Date(Date.UTC(view.y, view.m, 0)).getUTCDate();
    const dots = marked();
    const t = today();
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(h('span', { class: 'cal-pad' }));
    for (let d = 1; d <= days; d++) {
      const date = ymd(view.y, view.m, d);
      const cls = ['cal-day', date === value ? 'is-selected' : '', date === t ? 'is-today' : '', dots.has(date) ? 'has-dot' : '']
        .filter(Boolean)
        .join(' ');
      cells.push(
        h(
          'button',
          { type: 'button', class: cls, 'aria-pressed': String(date === value), 'aria-label': fmtDate(date), onClick: () => choose(date) },
          String(d),
        ),
      );
    }
    grid.replaceChildren(...cells);
  }

  function setOpen(next) {
    open = next;
    popover.classList.toggle('hidden', !open);
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      const base = value || today();
      view = { y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) };
      paint();
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onKey);
    } else {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', onKey);
    }
  }

  function outside(e) {
    if (!popover.contains(e.target) && !trigger.contains(e.target)) setOpen(false);
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      setOpen(false);
      trigger.focus();
    }
  }

  function choose(v) {
    value = v;
    label.textContent = v ? fmtDate(v) : 'Any day';
    trigger.classList.toggle('has-value', Boolean(v));
    setOpen(false);
    onChange(v);
  }

  trigger.addEventListener('click', () => setOpen(!open));

  return {
    trigger,
    popover,
    /** Call when the view goes away so document listeners don't leak. */
    destroy: () => setOpen(false),
    /** Re-draw the dots after the list reloads. */
    refresh: () => open && paint(),
  };
}
