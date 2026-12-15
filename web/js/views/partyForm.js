import { ApiError, api } from '../api.js';
import { debounce, h } from '../dom.js';
import { dayPicker } from '../dayPicker.js';
import { sameNumberBookings } from '../bookings.js';
import { fmt12, fmtDate, formatPhone } from '../format.js';
import { timePicker } from '../timePicker.js';

/**
 * The reservation form, shared by Home (New Party) and Tables (Edit Party).
 *
 * Live conflict check (advisory): shows "No conflict" or a short reason per clash.
 * When there is a conflict the submit button becomes "Add anyway" and the save is
 * sent with acknowledgeConflict, so staff can take the table and details now and
 * sort the clash out afterwards.
 */
export function partyForm({ restaurant, today = () => new Date().toISOString().slice(0, 10), bookedDates = () => new Set(), bookings = () => [], initial = {}, excludeId, submitLabel, onSubmit, onCancel }) {
  let conflicts = null; // null = unknown, [] = clear, [..] = clashes
  let seq = 0;
  let busy = false;

  const name = h('input', { type: 'text', value: initial.partyName ?? '', maxLength: 80, required: true, autocomplete: 'off', placeholder: 'Party name' });
  const phone = h('input', { type: 'tel', value: formatPhone(initial.phone ?? ''), inputMode: 'tel', required: true, autocomplete: 'off', placeholder: '(716) 635-9500' });
  // Advisory only: the same number on another upcoming booking (double call, repeat guest). Never blocks.
  const phoneNote = h('div', { class: 'phone-note', 'aria-live': 'polite' });
  function paintPhoneNote() {
    phoneNote.replaceChildren();
    const hits = sameNumberBookings(bookings(), phone.value, excludeId);
    if (!hits.length) return;
    const list = hits
      .slice(0, 2)
      .map((r) => `${r.partyName}, ${fmtDate(r.date)} ${fmt12(r.start)}`)
      .join(' · ');
    const more = hits.length > 2 ? ` · and ${hits.length - 2} more` : '';
    phoneNote.append(h('p', { class: 'msg msg-warn small' }, `⚠ This number is already booked: ${list}${more}`));
  }
  phone.addEventListener('input', () => {
    const f = formatPhone(phone.value);
    if (f !== phone.value) phone.value = f;
    paintPhoneNote();
  });
  // Custom pickers instead of native date/time inputs: those open full screen on iOS, pop the
  // keyboard, auto-fill today, and a single datetime-local overflowed narrow screens.
  const dateIn = dayPicker({ today, marked: bookedDates, value: initial.date ?? '', emptyLabel: 'Pick a date', ariaLabel: 'Date', onChange: () => recheck() });
  const timeIn = timePicker({ value: initial.start ?? '', emptyLabel: 'Pick a time', ariaLabel: 'Time', onChange: () => recheck() });
  const size = h('input', { type: 'number', min: restaurant.minPartySize, max: restaurant.maxPartySize, step: 1, inputMode: 'numeric', required: true, value: initial.size ?? '', placeholder: `${restaurant.minPartySize}+` });
  const notes = h('textarea', { maxLength: 500, rows: 2, placeholder: 'Order notes. Never enter card numbers.' }, initial.notes ?? '');

  const chosen = new Set(initial.tables ?? []);
  const chips = restaurant.tables.map((t) =>
    h(
      'label',
      { class: 'chip' },
      h('input', {
        type: 'checkbox',
        value: t.id,
        checked: chosen.has(t.id),
        onChange: (e) => {
          if (e.target.checked) chosen.add(t.id);
          else chosen.delete(t.id);
          recheck();
        },
      }),
      h('span', {}, t.id),
    ),
  );

  const status = h('div', { class: 'check-status', 'aria-live': 'polite' });
  const error = h('div', { class: 'msg msg-error hidden', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn-primary' }, submitLabel);

  const slot = () => {
    return { date: dateIn.value(), start: timeIn.value(), tables: [...chosen], size: size.value === '' ? null : Number(size.value) };
  };
  const slotReady = () => {
    const s = slot();
    return Boolean(s.date && s.start && s.tables.length && Number.isInteger(s.size));
  };

  function paintStatus(state) {
    status.replaceChildren();
    const warnings = state.warnings ?? [];
    if (state.kind === 'idle') {
      status.append(h('p', { class: 'msg msg-info small' }, 'Pick date, time, tables and size to check conflicts.'));
    } else if (state.kind === 'checking') {
      status.append(h('p', { class: 'msg msg-info small' }, 'Checking…'));
    } else if (state.kind === 'ok') {
      status.append(h('p', { class: 'msg msg-ok' }, '✓ No conflict'));
    } else if (state.kind === 'conflict') {
      status.append(
        h('div', { class: 'msg msg-warn' }, '⚠ Time conflict', h('ul', {}, state.conflicts.map((c) => h('li', {}, c.reason)))),
      );
    } else if (state.kind === 'invalid') {
      status.append(h('p', { class: 'msg msg-error small' }, state.message));
    }
    for (const w of warnings) status.append(h('p', { class: 'msg msg-warn small' }, `⚠ ${w}`));
    submit.textContent = state.kind === 'conflict' ? 'Add anyway' : submitLabel;
    submit.className = state.kind === 'conflict' ? 'btn-warn' : 'btn-primary';
  }

  async function runCheck() {
    if (!slotReady()) {
      conflicts = null;
      return paintStatus({ kind: 'idle' });
    }
    const mine = ++seq;
    paintStatus({ kind: 'checking' });
    try {
      const out = await api('POST', '/api/reservations/check', { ...slot(), excludeId });
      if (mine !== seq) return; // a newer check superseded this one
      conflicts = out.ok ? [] : out.conflicts;
      paintStatus(
        out.ok ? { kind: 'ok', warnings: out.warnings } : { kind: 'conflict', conflicts: out.conflicts, warnings: out.warnings },
      );
    } catch (err) {
      if (mine !== seq) return;
      conflicts = null;
      paintStatus({ kind: 'invalid', message: err instanceof ApiError ? err.message : 'Could not check right now.' });
    }
  }

  const debouncedCheck = debounce(runCheck, 350);
  // Any edit invalidates the last result at once, so a stale "conflict" can never be
  // acknowledged by accident. Until the new check lands, Add sends no override.
  const recheck = () => {
    conflicts = null;
    seq++;
    submit.textContent = submitLabel;
    submit.className = 'btn-primary';
    debouncedCheck();
  };
  recheck.cancel = debouncedCheck.cancel;
  size.addEventListener('input', recheck);

  const form = h(
    'form',
    { class: 'form party-form' },
    h('label', { class: 'field' }, 'Party name', name),
    h('div', { class: 'row' }, h('label', { class: 'field' }, 'Phone', phone), h('label', { class: 'field' }, 'Party size', size)),
    phoneNote,
    h('div', { class: 'field' }, h('span', {}, 'Date & time'), h('div', { class: 'row' }, h('div', { class: 'pick-wrap' }, dateIn.trigger, dateIn.popover), h('div', { class: 'pick-wrap' }, timeIn.trigger, timeIn.popover))),
    h('div', { class: 'field' }, h('span', {}, 'Tables (pick more than one to join them)'), h('div', { class: 'chips' }, chips)),
    h('label', { class: 'field' }, 'Notes (optional)', notes),
    status,
    error,
    h(
      'div',
      { class: onCancel ? 'dialog-actions' : '' },
      onCancel ? h('button', { type: 'button', onClick: onCancel }, 'Cancel') : null,
      submit,
    ),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    recheck.cancel();
    error.classList.add('hidden');
    if (!dateIn.value() || !timeIn.value()) {
      error.textContent = 'Pick a date and a time.';
      error.classList.remove('hidden');
      return;
    }
    busy = true;
    submit.disabled = true;
    const knownConflict = Array.isArray(conflicts) && conflicts.length > 0;
    try {
      await onSubmit({
        partyName: name.value,
        phone: phone.value,
        notes: notes.value,
        ...slot(),
        acknowledgeConflict: knownConflict,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data.conflicts) {
        // The picture changed since the live check; show it and let staff decide again.
        conflicts = err.data.conflicts;
        paintStatus({ kind: 'conflict', conflicts });
      } else {
        error.textContent = err instanceof ApiError ? err.message : 'Something went wrong. Try again.';
        error.classList.remove('hidden');
      }
    } finally {
      busy = false;
      submit.disabled = false;
    }
  });

  paintStatus({ kind: 'idle' });
  paintPhoneNote();
  if (initial.date) runCheck();

  return {
    el: form,
    reset() {
      form.reset();
      dateIn.set('');
      timeIn.set('');
      chosen.clear();
      for (const c of form.querySelectorAll('.chip input')) c.checked = false;
      conflicts = null;
      seq++;
      paintPhoneNote();
      paintStatus({ kind: 'idle' });
    },
  };
}

export const describeBooking = (r) => `${r.partyName} · ${r.tables.join('+')} · ${fmt12(r.start)}`;
