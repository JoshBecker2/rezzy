import { fmt12, toHHMM, toMinutes } from './time.mjs';

/**
 * Conflict rules (advisory - staff decide what to do about a clash):
 *  - A reservation occupies [start, start + duration) on every table it holds.
 *  - Duration comes from party-size bands in config/restaurant.json (soft window).
 *  - Two reservations conflict when they share at least one table and their
 *    windows truly overlap. Back-to-back is fine.
 *  - Party size vs table capacity is deliberately NOT checked.
 */

export function durationFor(size, config) {
  const band = config.durationBands.find((b) => size >= b.minSize && size <= b.maxSize);
  return band ? band.minutes : config.durationBands.at(-1).minutes;
}

export function windowOf(res) {
  const start = toMinutes(res.start);
  return { start, end: start + res.durationMin };
}

export const overlaps = (a, b) => a.start < b.end && b.start < a.end;

/**
 * Plain-field conflict search. `candidate` and `existing` items need
 * { id?, date, start, durationMin, tables[], size }.
 * Returns [{ withId, tables, date, start, end, size }].
 */
export function findConflicts(candidate, existing, { excludeId } = {}) {
  const win = windowOf(candidate);
  const out = [];
  for (const other of existing) {
    if (other.id === excludeId || other.id === candidate.id) continue;
    if (other.date !== candidate.date) continue;
    const shared = other.tables.filter((t) => candidate.tables.includes(t));
    if (shared.length === 0) continue;
    const ow = windowOf(other);
    if (!overlaps(win, ow)) continue;
    out.push({
      withId: other.id,
      tables: shared,
      date: other.date,
      start: other.start,
      end: toHHMM(ow.end),
      size: other.size,
    });
  }
  return out;
}

/** Short human reason a phone-taker can read aloud. Party name is optional (PII). */
export function describeConflict(c, partyName) {
  const who = partyName ? `held by ${partyName}` : 'already booked';
  return `${c.tables.join('+')} is ${who}, ${fmt12(c.start)}-${fmt12(c.end)} (${c.size} ppl)`;
}

/**
 * Compute conflicts across a whole list at once: Map<id, conflict[]>.
 * Used for the Home banner and Tables badges, so they clear on their own
 * once an edit or delete removes the overlap.
 */
export function conflictsByReservation(reservations) {
  const byDate = new Map();
  for (const r of reservations) {
    if (!byDate.has(r.date)) byDate.set(r.date, []);
    byDate.get(r.date).push(r);
  }
  const result = new Map();
  for (const day of byDate.values()) {
    for (const r of day) {
      const hits = findConflicts(r, day);
      if (hits.length) result.set(r.id, hits);
    }
  }
  return result;
}

/**
 * Advisory hours check: warns when the start is outside opening hours or the
 * soft window runs past closing. Never blocks - staff decide.
 */
export function hoursWarnings(slot, config) {
  if (!config.openTime || !config.closeTime) return [];
  const open = toMinutes(config.openTime);
  const close = toMinutes(config.closeTime);
  const start = toMinutes(slot.start);
  if (start < open || start >= close) {
    return [`Outside opening hours (${fmt12(config.openTime)}-${fmt12(config.closeTime)})`];
  }
  if (start + slot.durationMin > close) {
    return [`Runs past closing: ends ${fmt12(toHHMM(start + slot.durationMin))}, closes ${fmt12(config.closeTime)}`];
  }
  return [];
}
