import { api } from '../api.js';
import { h } from '../dom.js';
import { nextUp } from '../bookings.js';
import { fmt12, fmtDate, formatPhone, tablesLabel, telHref } from '../format.js';
import { icon } from '../icons.js';
import { toast } from '../ui.js';
import { partyForm } from './partyForm.js';

/** Unique clashing pairs across the loaded reservations, for the alert banner. */
export function conflictPairs(reservations) {
  const byId = new Map(reservations.map((r) => [r.id, r]));
  const seen = new Set();
  const pairs = [];
  for (const r of reservations) {
    for (const c of r.conflicts) {
      const key = [r.id, c.withId].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const other = byId.get(c.withId);
      if (other) pairs.push({ a: r, b: other, tables: c.tables });
    }
  }
  return pairs.sort((x, y) => `${x.a.date}${x.a.start}`.localeCompare(`${y.a.date}${y.a.start}`));
}

export function homeView(ctx) {
  const banner = h('div');
  const nextCard = h('div');

  function paintBanner() {
    banner.replaceChildren();
    const pairs = conflictPairs(ctx.upcoming);
    if (!pairs.length) return;
    const shown = pairs.slice(0, 3);
    banner.append(
      h(
        'section',
        { class: 'card conflict-banner', role: 'alert' },
        h('h2', {}, `⚠ ${pairs.length} time conflict${pairs.length === 1 ? ' needs' : 's need'} resolving`),
        h(
          'ul',
          {},
          shown.map((p) =>
            h('li', {}, `${p.a.partyName} & ${p.b.partyName}: ${tablesLabel(p.tables)}, ${fmtDate(p.a.date)} ${fmt12(p.a.start)}`),
          ),
          pairs.length > shown.length ? h('li', { class: 'muted' }, `…and ${pairs.length - shown.length} more`) : null,
        ),
        h('button', { type: 'button', class: 'see-all', onClick: () => (location.hash = '#/tables?conflicts=1') }, 'Review conflicts'),
      ),
    );
  }

  function nextEntry(r) {
    return h(
      'div',
      { class: 'next-entry' },
      h('div', { class: 'next-name' }, r.partyName),
      h(
        'div',
        { class: 'next-meta' },
        h(
          'div',
          {},
          h('div', {}, `${fmt12(r.start)}  ·  ${fmtDate(r.date)}`),
          h('div', { class: 'muted' }, `@${tablesLabel(r.tables)} (${r.size} ppl)`),
          h('div', { class: 'muted' }, formatPhone(r.phone)),
        ),
        h('a', { class: 'call', href: telHref(r.phone), 'aria-label': `Call ${r.partyName}` }, icon('phone')),
      ),
    );
  }

  function paintNext() {
    nextCard.replaceChildren();
    // Every party starting at the next time slot, not just one: two can arrive together.
    const next = nextUp(ctx.upcoming, ctx.now);
    nextCard.append(
      h(
        'section',
        { class: next.length ? 'card next' : 'card' },
        next.length
          ? [
              h('div', { class: 'next-label' }, next.length === 1 ? 'Next reservation' : `Next reservations · ${next.length} at ${fmt12(next[0].start)}`),
              ...next.map(nextEntry),
            ]
          : h('p', { class: 'muted' }, 'No upcoming reservations.'),
        h('button', { type: 'button', class: 'see-all', onClick: () => (location.hash = '#/tables') }, 'See all'),
      ),
    );
  }

  const paint = () => {
    paintBanner();
    paintNext();
  };

  let newParty;
  if (ctx.can('reservation:create')) {
    const form = partyForm({
      restaurant: ctx.restaurant,
      today: () => ctx.now.date,
      bookedDates: () => new Set(ctx.upcoming.map((r) => r.date)),
      bookings: () => ctx.upcoming,
      submitLabel: 'Add Party',
      async onSubmit(payload) {
        const { reservation } = await api('POST', '/api/reservations', payload);
        const flagged = reservation.conflicts.length > 0;
        toast(
          flagged
            ? `Added ${reservation.partyName} with a time conflict. A manager needs to resolve it.`
            : `Added ${reservation.partyName} · ${tablesLabel(reservation.tables)} · ${fmt12(reservation.start)}`,
          { warn: flagged, ms: flagged ? 6000 : 3500 },
        );
        form.reset();
        await ctx.reload();
      },
    });
    newParty = h('section', { class: 'card' }, h('h2', {}, 'New party'), form.el);
  } else {
    newParty = h('section', { class: 'card' }, h('p', { class: 'muted' }, "Your account can't add reservations."));
  }

  paint();
  const unsubscribe = ctx.subscribe(paint);
  return { el: h('main', { class: 'view' }, banner, nextCard, newParty), destroy: unsubscribe };
}
