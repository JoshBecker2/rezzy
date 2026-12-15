import { h } from './dom.js';
import { fmt12 } from './format.js';
import { popover } from './popover.js';

const HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
const pad = (n) => String(n).padStart(2, '0');

/**
 * A compact time popover, styled like the day calendar: hour, minute and AM/PM buttons.
 * No keyboard and no full-screen native picker.
 *
 * Tapping an hour alone already gives a valid time (:00, defaulting to PM since this is a
 * dinner book); minute and AM/PM refine it. Value is "HH:mm" (24-hour), or '' when empty.
 *
 *   onChange(value): called on every change, '' when reset
 */
export function timePicker({ value = '', emptyLabel = 'Pick a time', ariaLabel = 'Time', onChange = () => {} }) {
  let hour = 0; // 1-12, 0 = nothing chosen
  let minute = 0;
  let pm = true;

  const label = h('span', {}, emptyLabel);
  const trigger = h('button', { type: 'button', class: 'field-btn', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': ariaLabel }, label);

  const hourBtns = HOURS.map((n) => h('button', { type: 'button', class: 'pick', onClick: () => setHour(n) }, String(n)));
  const minBtns = MINUTES.map((n) => h('button', { type: 'button', class: 'pick', onClick: () => setMinute(n) }, `:${pad(n)}`));
  const amBtn = h('button', { type: 'button', class: 'pick', onClick: () => setPm(false) }, 'AM');
  const pmBtn = h('button', { type: 'button', class: 'pick', onClick: () => setPm(true) }, 'PM');
  const reset = h('button', { type: 'button', class: 'btn-small', onClick: () => choose('', true) }, 'Reset');
  const done = h('button', { type: 'button', class: 'btn-small btn-primary', onClick: () => pop.close() }, 'Done');

  const panel = h(
    'div',
    { class: 'pop time-pop hidden', role: 'dialog', 'aria-label': 'Choose a time' },
    h('div', { class: 'pop-title' }, 'Hour'),
    h('div', { class: 'pick-grid' }, hourBtns),
    h('div', { class: 'pop-title' }, 'Minute'),
    h('div', { class: 'pick-grid' }, minBtns),
    h('div', { class: 'pick-ampm' }, amBtn, pmBtn),
    h('div', { class: 'cal-foot' }, reset, done),
  );
  const pop = popover({ trigger, panel });

  const current = () => {
    if (!hour) return '';
    const h24 = (hour % 12) + (pm ? 12 : 0);
    return `${pad(h24)}:${pad(minute)}`;
  };

  function paint() {
    const v = current();
    label.textContent = v ? fmt12(v) : emptyLabel;
    trigger.classList.toggle('has-value', Boolean(v));
    HOURS.forEach((n, i) => mark(hourBtns[i], hour === n));
    MINUTES.forEach((n, i) => mark(minBtns[i], hour !== 0 && minute === n));
    mark(amBtn, hour !== 0 && !pm);
    mark(pmBtn, hour !== 0 && pm);
  }
  const mark = (btn, on) => {
    btn.classList.toggle('is-selected', on);
    btn.setAttribute('aria-pressed', String(on));
  };

  function changed() {
    paint();
    onChange(current());
  }
  function setHour(n) {
    hour = n;
    changed();
  }
  function setMinute(n) {
    if (!hour) hour = 12; // a minute before an hour: start from noon
    minute = n;
    changed();
  }
  function setPm(v) {
    pm = v;
    if (!hour) return paint();
    changed();
  }

  /** Load "HH:mm" (or '' to clear). `notify` also fires onChange. */
  function choose(v, notify = false) {
    if (v) {
      const [hh, mm] = v.split(':').map(Number);
      hour = hh % 12 === 0 ? 12 : hh % 12;
      minute = mm;
      pm = hh >= 12;
    } else {
      hour = 0;
      minute = 0;
      pm = true;
    }
    paint();
    if (notify) {
      onChange(current());
      pop.close();
    }
  }

  choose(value);

  return {
    trigger,
    popover: panel,
    value: current,
    set: (v) => choose(v),
    destroy: () => pop.destroy(),
  };
}
