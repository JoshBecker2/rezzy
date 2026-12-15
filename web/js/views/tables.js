import { ApiError, api } from '../api.js';
import { h } from '../dom.js';
import { dayPicker } from '../dayPicker.js';
import { addDays, digits, fmt12, fmtDate, formatPhone, tablesLabel, telHref } from '../format.js';
import { confirmDialog, openSheet, toast } from '../ui.js';
import { partyForm } from './partyForm.js';

/** Reservations list ("Tables" tab): find, sort, edit, remove. Edit/Remove only appear for roles allowed to. */
export function tablesView(ctx, params = new URLSearchParams()) {
  const state = {
    q: '',
    sort: 'date',
    past: false,
    day: '',
    conflictsOnly: params.get('conflicts') === '1',
    items: [],
    error: null,
    loading: true,
  };

  const find = h('input', { type: 'search', placeholder: 'Name or phone #', 'aria-label': 'Find by name or phone number', autocomplete: 'off' });
  const sort = h(
    'select',
    { 'aria-label': 'Sort by' },
    h('option', { value: 'date' }, 'Date'),
    h('option', { value: 'az' }, 'A-Z'),
  );
  // To go back to the browser's own date input, replace this with:
  //   const day = h('input', { type: 'date', 'aria-label': 'Show a single day' });
  // and restore the `day.addEventListener('change', ...)` handler and the plain `day` in the toolbar.
  const dayFilter = dayPicker({
    today: () => ctx.now.date,
    marked: () => new Set(state.items.map((r) => r.date)),
    onChange(value) {
      state.day = value;
      paint();
    },
  });
  const upcomingBtn = h('button', { type: 'button', 'aria-pressed': 'true' }, 'Upcoming');
  const pastBtn = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Past');
  const conflictBtn = h('button', { type: 'button', class: 'btn-small', 'aria-pressed': String(state.conflictsOnly) }, '⚠ Conflicts');
  const list = h('div', { class: 'list' });

  const syncControls = () => {
    upcomingBtn.setAttribute('aria-pressed', String(!state.past));
    pastBtn.setAttribute('aria-pressed', String(state.past));
    conflictBtn.setAttribute('aria-pressed', String(state.conflictsOnly));
    conflictBtn.className = state.conflictsOnly ? 'btn-small btn-warn' : 'btn-small';
  };

  async function load() {
    const today = ctx.now.date;
    const range = state.past ? { from: addDays(today, -180), to: addDays(today, -1) } : { from: today, to: addDays(today, 365) };
    try {
      const out = await api('GET', `/api/reservations?from=${range.from}&to=${range.to}`);
      state.items = out.reservations;
      state.error = null;
    } catch (err) {
      state.error = err instanceof ApiError ? err.message : 'Could not load reservations.';
    }
    state.loading = false;
    paint();
    dayFilter.refresh();
  }

  function visible() {
    const q = state.q.trim().toLowerCase();
    const qd = digits(q);
    let rows = state.items.filter((r) => {
      if (state.day && r.date !== state.day) return false;
      if (state.conflictsOnly && r.conflicts.length === 0) return false;
      if (!q) return true;
      return r.partyName.toLowerCase().includes(q) || (qd.length >= 3 && digits(r.phone).includes(qd));
    });
    if (state.sort === 'az') rows = [...rows].sort((a, b) => a.partyName.localeCompare(b.partyName));
    else {
      const key = (r) => `${r.date}${r.start}`;
      rows = [...rows].sort((a, b) => (state.past ? key(b).localeCompare(key(a)) : key(a).localeCompare(key(b))));
    }
    return rows;
  }

  function card(r) {
    // Managers edit anything; Staff only the reservations they took themselves.
    const canEdit = ctx.can('reservation:update') || (ctx.can('reservation:update:own') && r.takenBy?.sub === ctx.me.user.sub);
    const canDelete = ctx.can('reservation:delete');
    return h(
      'article',
      { class: `card res${r.conflicts.length ? ' has-conflict' : ''}` },
      h(
        'div',
        { class: 'res-top' },
        h('div', { class: 'res-name' }, r.partyName),
        h('div', { class: 'res-when' }, h('strong', {}, fmt12(r.start)), h('span', { class: 'muted small' }, fmtDate(r.date))),
      ),
      h(
        'div',
        { class: 'res-bottom' },
        h(
          'div',
          { class: 'res-info' },
          h('a', { href: telHref(r.phone) }, formatPhone(r.phone)),
          h('span', { class: 'muted small' }, `${tablesLabel(r.tables)} · ${r.size} ppl`),
          h('span', { class: 'muted small' }, `Taken by: ${r.takenBy?.name ?? 'unknown'}`),
        ),
        canEdit || canDelete
          ? h(
              'div',
              { class: 'res-actions' },
              canEdit ? h('button', { type: 'button', class: 'btn-small', onClick: () => edit(r) }, 'Edit Party') : null,
              canDelete ? h('button', { type: 'button', class: 'btn-small btn-danger', onClick: () => remove(r) }, 'Remove') : null,
            )
          : null,
      ),
      r.notes ? h('div', { class: 'res-notes' }, r.notes) : null,
      r.conflicts.length
        ? h('div', { class: 'msg msg-warn' }, '⚠ Time conflict', h('ul', {}, r.conflicts.map((c) => h('li', {}, c.reason))))
        : null,
    );
  }

  function paint() {
    list.replaceChildren();
    syncControls();
    if (state.loading) return list.append(h('p', { class: 'empty' }, 'Loading…'));
    if (state.error) return list.append(h('p', { class: 'msg msg-error', role: 'alert' }, state.error));
    const rows = visible();
    if (!rows.length) {
      return list.append(
        h('p', { class: 'empty' }, state.items.length ? 'No reservations match.' : state.past ? 'No past reservations.' : 'No upcoming reservations.'),
      );
    }
    list.append(...rows.map(card));
  }

  async function refresh() {
    // Reload Home's data/badge too, but without re-notifying this view (load() already runs here).
    await Promise.all([load(), ctx.reload({ notify: false })]);
  }

  function edit(r) {
    const form = partyForm({
      restaurant: ctx.restaurant,
      today: () => ctx.now.date,
      // Days that already have reservations (not counting the one being edited), so staff know to double check.
      bookedDates: () => new Set(ctx.upcoming.filter((x) => x.id !== r.id).map((x) => x.date)),
      bookings: () => ctx.upcoming,
      initial: r,
      excludeId: r.id,
      submitLabel: 'Save changes',
      onCancel: () => sheet.close(),
      async onSubmit(payload) {
        const { reservation } = await api('PUT', `/api/reservations/${encodeURIComponent(r.id)}`, { ...payload, expectedUpdatedAt: r.updatedAt });
        sheet.close();
        toast(reservation.conflicts.length ? 'Saved, but a time conflict remains.' : 'Reservation updated', { warn: reservation.conflicts.length > 0 });
        await refresh();
      },
    });
    const sheet = openSheet('Edit party', form.el);
  }

  async function remove(r) {
    const ok = await confirmDialog({
      title: 'Remove reservation?',
      message: `Remove ${r.partyName} on ${fmtDate(r.date)} at ${fmt12(r.start)}? This can't be undone.`,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    try {
      await api('DELETE', `/api/reservations/${encodeURIComponent(r.id)}`);
      toast('Reservation removed');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Could not remove it', { warn: true });
    }
    await refresh();
  }

  find.addEventListener('input', () => {
    state.q = find.value;
    paint();
  });
  sort.addEventListener('change', () => {
    state.sort = sort.value;
    paint();
  });
  upcomingBtn.addEventListener('click', () => {
    if (!state.past) return;
    state.past = false;
    state.loading = true;
    paint();
    load();
  });
  pastBtn.addEventListener('click', () => {
    if (state.past) return;
    state.past = true;
    state.loading = true;
    paint();
    load();
  });
  conflictBtn.addEventListener('click', () => {
    state.conflictsOnly = !state.conflictsOnly;
    paint();
  });

  const toolbar = h(
    'section',
    { class: 'card toolbar' },
    h('div', { class: 'row' }, h('label', { class: 'field' }, 'Find', find), h('label', { class: 'field' }, 'Sort by', sort)),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Which reservations' }, upcomingBtn, pastBtn),
    h(
      'div',
      { class: 'row' },
      h('div', { class: 'field' }, h('span', {}, 'Day'), dayFilter.trigger),
      h('div', { class: 'toolbar-end' }, conflictBtn),
    ),
    dayFilter.popover,
  );

  paint();
  load();
  // Keep the list fresh as other staff add reservations (Home's reload also notifies us).
  const unsubscribe = ctx.subscribe(() => {
    if (document.querySelector('dialog[open]')) return; // don't disturb an open edit/confirm
    load();
  });

  return {
    el: h('main', { class: 'view' }, toolbar, list),
    destroy() {
      unsubscribe();
      dayFilter.destroy();
    },
  };
}
