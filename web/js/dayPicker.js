import { h } from './dom.js';
import { fmtDate } from './format.js';
import { icon } from './icons.js';
import { popover } from './popover.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`; // m is 1-12

/**
 * A compact single-day calendar popover (replaces the full-screen native date input).
 *
 * Nothing is filled in until a day is tapped. "Reset" clears the choice and closes it.
 * It opens as a small popover next to the trigger (see popover.js) instead of taking over the screen.
 *
 *   today():  the restaurant's "today" as YYYY-MM-DD (sets the starting month, outlines today)
 *   marked(): Set of YYYY-MM-DD that have reservations (shown with a dot)
 *   value:    initial YYYY-MM-DD, or ''
 *   emptyLabel: trigger text while nothing is chosen ("Any day" on the Tables filter)
 *   onChange(value): '' when reset, otherwise YYYY-MM-DD
 */
export function dayPicker({ today, marked = () => new Set(), value: initial = '', emptyLabel = 'Any day', ariaLabel = 'Show a single day', onChange = () => {} }) {
  let value = initial;
  let view = { y: 0, m: 1 }; // month on show

  const label = h('span', {}, value ? fmtDate(value) : emptyLabel);
  const trigger = h(
    'button',
    { type: 'button', class: 'field-btn', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': ariaLabel },
    label,
  );
  trigger.classList.toggle('has-value', Boolean(value));
  const monthTitle = h('strong', { 'aria-live': 'polite' });
  const grid = h('div', { class: 'cal-grid', role: 'grid' });
  const prev = h('button', { type: 'button', class: 'cal-nav', 'aria-label': 'Previous month', onClick: () => shift(-1) }, icon('chevronLeft'));
  const next = h('button', { type: 'button', class: 'cal-nav', 'aria-label': 'Next month', onClick: () => shift(1) }, icon('chevronRight'));
  const reset = h('button', { type: 'button', class: 'btn-small', onClick: () => choose('') }, 'Reset');
  const panel = h(
    'div',
    { class: 'pop cal hidden', role: 'dialog', 'aria-label': 'Choose a day' },
    h('div', { class: 'cal-head' }, prev, monthTitle, next),
    h('div', { class: 'cal-week', 'aria-hidden': 'true' }, WEEKDAYS.map((d) => h('span', {}, d))),
    grid,
    h('div', { class: 'cal-foot' }, h('span', { class: 'cal-key' }, 'Has reservations'), reset),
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

  const pop = popover({
    trigger,
    panel,
    onOpen() {
      const base = value || today();
      view = { y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) };
      paint();
    },
  });

  function choose(v) {
    value = v;
    label.textContent = v ? fmtDate(v) : emptyLabel;
    trigger.classList.toggle('has-value', Boolean(v));
    pop.close();
    onChange(v);
  }

  return {
    trigger,
    popover: panel,
    value: () => value,
    /** Set the day (or '') without calling onChange. */
    set(v) {
      value = v;
      label.textContent = v ? fmtDate(v) : emptyLabel;
      trigger.classList.toggle('has-value', Boolean(v));
    },
    /** Call when the view goes away so document listeners don't leak. */
    destroy: () => pop.destroy(),
    /** Re-draw the dots after the list reloads. */
    refresh: () => pop.isOpen() && paint(),
  };
}
