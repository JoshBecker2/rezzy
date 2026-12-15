import { randomUUID } from 'node:crypto';
import { can } from '../lib/authorize.mjs';
import { containsCardNumber } from '../lib/cardGuard.mjs';
import { conflictsByReservation, describeConflict, durationFor, findConflicts, hoursWarnings } from '../lib/conflict.mjs';
import { decryptJson, encryptJson } from '../lib/crypto.mjs';
import { HttpError } from '../lib/http.mjs';
import { addDays, isValidDate, isValidTime, nowIn, toHHMM, toMinutes } from '../lib/time.mjs';

const MAX_RANGE_DAYS = 400;

const bad = (field, message) => new HttpError(400, message, { field });

/* ------------------------------ validation ------------------------------ */

/** date, start, tables, size - everything the conflict check needs. */
export function validateSlot(body, config) {
  if (!isValidDate(body.date)) throw bad('date', 'Pick a valid date');
  if (!isValidTime(body.start)) throw bad('start', 'Pick a valid time');

  const tableIds = config.tables.map((t) => t.id);
  if (!Array.isArray(body.tables) || body.tables.length === 0) throw bad('tables', 'Choose at least one table');
  const unique = [...new Set(body.tables.map(String))];
  if (unique.some((t) => !tableIds.includes(t))) throw bad('tables', 'Unknown table');
  const tables = tableIds.filter((t) => unique.includes(t));

  const size = body.size;
  if (!Number.isInteger(size)) throw bad('size', 'Enter the party size');
  if (size < config.minPartySize) throw bad('size', `Reservations are for ${config.minPartySize}+ people`);
  if (size > config.maxPartySize) throw bad('size', `Party size can't exceed ${config.maxPartySize}`);

  return { date: body.date, start: body.start, tables, size, durationMin: durationFor(size, config) };
}

/** Slot plus the customer's details. */
export function validateParty(body, config) {
  const slot = validateSlot(body, config);

  const partyName = typeof body.partyName === 'string' ? body.partyName.trim() : '';
  if (!partyName || partyName.length > 80) throw bad('partyName', 'Enter a party name (80 characters max)');

  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const digits = phone.replace(/\D/g, '');
  if (!/^[+()\-.\s\d]{7,25}$/.test(phone) || digits.length < 7 || digits.length > 15) {
    throw bad('phone', 'Enter a valid phone number');
  }

  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  if (notes.length > 500) throw bad('notes', 'Notes are limited to 500 characters');
  if ([partyName, notes].some(containsCardNumber)) {
    throw bad('notes', 'That looks like a card number. Never store card numbers here.');
  }

  return { ...slot, partyName, phone, notes };
}

/* -------------------------------- helpers -------------------------------- */

const endOf = (r) => toHHMM(toMinutes(r.start) + r.durationMin);

async function readPii(item) {
  try {
    return await decryptJson(item.pii);
  } catch (err) {
    console.error('Could not decrypt reservation', item.id, err.message);
    return { partyName: '(unreadable)', phone: '', notes: '' };
  }
}

const toActor = (user) => ({ sub: user.sub, name: user.name });

/** An ISO timestamp strictly later than `prev`, so optimistic-lock checks can't tie. */
function stampAfter(prev, date) {
  const t = Math.max(date.getTime(), new Date(prev).getTime() + 1);
  return new Date(t).toISOString();
}

function publicShape(item, pii, conflicts = []) {
  return {
    id: item.id,
    date: item.date,
    start: item.start,
    end: endOf(item),
    durationMin: item.durationMin,
    tables: item.tables,
    size: item.size,
    partyName: pii.partyName,
    phone: pii.phone,
    notes: pii.notes,
    takenBy: item.takenBy,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    updatedBy: item.updatedBy ?? null,
    conflictOverride: item.conflictOverride ?? null,
    conflicts,
  };
}

/** Turn raw conflicts into readable reasons; names only for callers who may read reservations. */
async function describe(conflicts, store, user, permissions) {
  const mayNames = can(user.groups, 'reservation:read', permissions);
  return Promise.all(
    conflicts.map(async (c) => {
      let name;
      if (mayNames) {
        const other = await store.get(c.withId);
        if (other?.pii) name = (await readPii(other)).partyName;
      }
      return { withId: c.withId, tables: c.tables, start: c.start, end: c.end, size: c.size, reason: describeConflict(c, name) };
    }),
  );
}

/* --------------------------------- routes --------------------------------- */

export function reservationRoutes({ store, config, permissions, now = () => new Date() }) {
  const sameDay = (date) => store.listRange(date, date);

  return [
    {
      route: 'POST /api/reservations/check',
      action: 'reservation:check',
      async run({ user, body }) {
        const slot = validateSlot(body, config);
        const existing = await sameDay(slot.date);
        const hits = findConflicts(slot, existing, { excludeId: typeof body.excludeId === 'string' ? body.excludeId : undefined });
        const warnings = hoursWarnings(slot, config);
        if (hits.length === 0) return { body: { ok: true, conflicts: [], warnings } };
        return { body: { ok: false, conflicts: await describe(hits, store, user, permissions), warnings } };
      },
    },

    {
      route: 'GET /api/reservations',
      action: 'reservation:read',
      async run({ query }) {
        const today = nowIn(config.timezone, now()).date;
        const from = query.from ?? today;
        const to = query.to ?? addDays(from, 120);
        if (!isValidDate(from) || !isValidDate(to) || to < from) throw new HttpError(400, 'Invalid date range');
        if ((new Date(to) - new Date(from)) / 86_400_000 > MAX_RANGE_DAYS) {
          throw new HttpError(400, `Date range is limited to ${MAX_RANGE_DAYS} days`);
        }

        const items = await store.listRange(from, to);
        const piis = await Promise.all(items.map(readPii));
        const names = new Map(items.map((it, i) => [it.id, piis[i].partyName]));
        const clashes = conflictsByReservation(items);

        const reservations = items.map((it, i) =>
          publicShape(
            it,
            piis[i],
            (clashes.get(it.id) ?? []).map((c) => ({
              withId: c.withId,
              tables: c.tables,
              reason: describeConflict(c, names.get(c.withId)),
            })),
          ),
        );
        return { body: { now: nowIn(config.timezone, now()), reservations } };
      },
    },

    {
      route: 'POST /api/reservations',
      action: 'reservation:create',
      async run({ user, body }) {
        const clean = validateParty(body, config);
        const existing = await sameDay(clean.date);
        const hits = findConflicts(clean, existing);
        if (hits.length && body.acknowledgeConflict !== true) {
          return { status: 409, body: { ok: false, conflicts: await describe(hits, store, user, permissions) } };
        }

        const id = randomUUID();
        const at = now().toISOString();
        const actor = toActor(user);
        const item = {
          id,
          status: 'active',
          date: clean.date,
          start: clean.start,
          durationMin: clean.durationMin,
          tables: clean.tables,
          size: clean.size,
          pii: await encryptJson({ partyName: clean.partyName, phone: clean.phone, notes: clean.notes }),
          takenBy: actor,
          createdAt: at,
          updatedAt: at,
          ...(hits.length ? { conflictOverride: { by: actor, at, withIds: hits.map((h) => h.withId) } } : {}),
        };
        await store.create(item, {
          action: hits.length ? 'create+override' : 'create',
          resId: id,
          by: actor,
          at,
          ...(hits.length ? { conflictWith: hits.map((h) => h.withId) } : {}),
        });

        const clashes = await describe(hits, store, user, permissions);
        return {
          status: 201,
          body: { reservation: publicShape(item, clean, clashes.map((c) => ({ withId: c.withId, tables: c.tables, reason: c.reason }))) },
        };
      },
    },

    {
      route: 'PUT /api/reservations/{id}',
      // Either may edit anyone's, or (":own") only the reservations they took themselves.
      action: ['reservation:update', 'reservation:update:own'],
      async run({ user, body, params }) {
        const cur = await store.get(params.id);
        if (!cur || cur.status !== 'active') throw new HttpError(404, 'Reservation not found');
        if (!can(user.groups, 'reservation:update', permissions) && cur.takenBy?.sub !== user.sub) {
          throw new HttpError(403, 'You can only edit reservations you took');
        }
        if (body.expectedUpdatedAt && body.expectedUpdatedAt !== cur.updatedAt) {
          throw new HttpError(409, 'This reservation was changed by someone else. Reload and try again.');
        }

        const clean = validateParty(body, config);
        const existing = await sameDay(clean.date);
        const hits = findConflicts({ ...clean, id: cur.id }, existing, { excludeId: cur.id });
        if (hits.length && body.acknowledgeConflict !== true) {
          return { status: 409, body: { ok: false, conflicts: await describe(hits, store, user, permissions) } };
        }

        const before = await readPii(cur);
        const changed = [
          ...['date', 'start', 'size'].filter((f) => clean[f] !== cur[f]),
          ...(clean.tables.join() !== cur.tables.join() ? ['tables'] : []),
          ...['partyName', 'phone', 'notes'].filter((f) => clean[f] !== before[f]),
        ];

        const at = stampAfter(cur.updatedAt, now());
        const actor = toActor(user);
        const next = {
          ...cur,
          date: clean.date,
          start: clean.start,
          durationMin: clean.durationMin,
          tables: clean.tables,
          size: clean.size,
          pii: await encryptJson({ partyName: clean.partyName, phone: clean.phone, notes: clean.notes }),
          updatedAt: at,
          updatedBy: actor,
        };
        if (hits.length) next.conflictOverride = { by: actor, at, withIds: hits.map((h) => h.withId) };
        else delete next.conflictOverride;

        await store.replace(next, cur.updatedAt, {
          action: hits.length ? 'update+override' : 'update',
          resId: cur.id,
          by: actor,
          at,
          fields: changed, // field names only, never values
        });

        const clashes = await describe(hits, store, user, permissions);
        return {
          body: { reservation: publicShape(next, clean, clashes.map((c) => ({ withId: c.withId, tables: c.tables, reason: c.reason }))) },
        };
      },
    },

    {
      route: 'DELETE /api/reservations/{id}',
      action: 'reservation:delete',
      async run({ user, params }) {
        const cur = await store.get(params.id);
        if (!cur || cur.status !== 'active') throw new HttpError(404, 'Reservation not found');
        const at = stampAfter(cur.updatedAt, now());
        const actor = toActor(user);
        // Soft delete: drop the customer's PII, keep the who/when record.
        const { pii, conflictOverride, ...rest } = cur;
        const next = { ...rest, status: 'deleted', deletedAt: at, deletedBy: actor, updatedAt: at };
        await store.replace(next, cur.updatedAt, { action: 'delete', resId: cur.id, by: actor, at });
        return { body: { ok: true } };
      },
    },
  ];
}
