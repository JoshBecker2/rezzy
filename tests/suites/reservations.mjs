import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MANAGER, STAFF, makeHarness, party } from '../helpers.mjs';

const RANGE = { from: '2026-12-01', to: '2026-12-31' };

/**
 * End-to-end behaviour of the reservation API, run against any store
 * (in-memory for fast unit runs, DynamoDB Local for the real thing).
 * `getStore` is called per test so each test starts empty.
 */
export function reservationSuite(label, getStore) {
  describe(`reservations (${label})`, () => {
    const setup = async () => makeHarness({ store: await getStore() });

    const book = async (h, over = {}, user = MANAGER, extra = {}) =>
      h.call('POST /api/reservations', { user, body: { ...party(over), ...extra } });

    it('creates a reservation and records who took it from the token, not the body', async () => {
      const h = await setup();
      const res = await book(h, {}, STAFF, { takenBy: { sub: 'forged', name: 'Forged' } });
      assert.equal(res.status, 201);
      assert.deepEqual(res.body.reservation.takenBy, { sub: STAFF.sub, name: STAFF.name });
      assert.equal(res.body.reservation.end, '18:00'); // 12 ppl -> 90 min band
    });

    it('stores customer PII as ciphertext and plain scheduling fields in the clear', async () => {
      const h = await setup();
      const { body } = await book(h, { partyName: 'Zelda Zimmerman', phone: '716-555-0199', notes: 'birthday' });
      const raw = await h.store.get(body.reservation.id);
      assert.match(raw.pii, /^v1:local:/);
      const dump = JSON.stringify(raw);
      for (const secret of ['Zelda', 'Zimmerman', '555-0199', 'birthday']) {
        assert.ok(!dump.includes(secret), `${secret} must not appear in stored item`);
      }
      assert.equal(raw.date, '2026-12-28');
      assert.deepEqual(raw.tables, ['T10']);
    });

    it('lists reservations decrypted, in date/time order', async () => {
      const h = await setup();
      await book(h, { partyName: 'Late', start: '20:00', tables: ['T9'] });
      await book(h, { partyName: 'Early', start: '17:00', tables: ['T10'] });
      const { status, body } = await h.call('GET /api/reservations', { user: STAFF, query: RANGE });
      assert.equal(status, 200);
      assert.deepEqual(body.reservations.map((r) => r.partyName), ['Early', 'Late']);
      assert.equal(body.reservations[0].phone, '(716) 635-9500');
    });

    describe('conflict check', () => {
      it('is OK when nothing overlaps', async () => {
        const h = await setup();
        const { body } = await h.call('POST /api/reservations/check', { user: STAFF, body: party() });
        assert.equal(body.ok, true);
      });

      it('warns (without blocking) when outside hours or running past closing', async () => {
        const h = await setup();
        const check = async (over) =>
          (await h.call('POST /api/reservations/check', { user: STAFF, body: party(over) })).body;
        assert.deepEqual((await check({ start: '18:00' })).warnings, []);
        const early = await check({ start: '09:00' });
        assert.equal(early.ok, true);
        assert.match(early.warnings[0], /Outside opening hours \(11:00 AM-11:00 PM\)/);
        const late = await check({ start: '22:00', size: 12 });
        assert.match(late.warnings[0], /Runs past closing: ends 11:30 PM, closes 11:00 PM/);
        const booked = await book(h, { start: '09:00' });
        assert.equal(booked.status, 201);
      });

      it('same table overlapping -> conflict with a short readable reason', async () => {
        const h = await setup();
        await book(h, { partyName: 'Amanda B', tables: ['T9'] });
        const { body } = await h.call('POST /api/reservations/check', {
          user: STAFF,
          body: party({ tables: ['T9'], start: '17:00', size: 10 }),
        });
        assert.equal(body.ok, false);
        assert.equal(body.conflicts[0].reason, 'T9 is held by Amanda B, 4:30 PM-6:00 PM (12 ppl)');
      });

      it('a free T10 at the same time as a busy T9 is not a conflict', async () => {
        const h = await setup();
        await book(h, { tables: ['T9'] });
        const { body } = await h.call('POST /api/reservations/check', { user: STAFF, body: party({ tables: ['T10'] }) });
        assert.equal(body.ok, true);
      });

      it('joined tables conflict if ANY table is taken, and name only the clashing one', async () => {
        const h = await setup();
        await book(h, { tables: ['T8'] });
        const clash = await h.call('POST /api/reservations/check', { user: STAFF, body: party({ tables: ['T7', 'T8'] }) });
        assert.equal(clash.body.ok, false);
        assert.deepEqual(clash.body.conflicts[0].tables, ['T8']);
        const fine = await h.call('POST /api/reservations/check', { user: STAFF, body: party({ tables: ['T7', 'T9'] }) });
        assert.equal(fine.body.ok, true);
      });

      it('back-to-back is fine; one minute of overlap is not', async () => {
        const h = await setup();
        await book(h, { start: '16:30', size: 12 }); // 16:30-18:00
        const ok = await h.call('POST /api/reservations/check', { user: STAFF, body: party({ start: '18:00' }) });
        assert.equal(ok.body.ok, true);
        const no = await h.call('POST /api/reservations/check', { user: STAFF, body: party({ start: '17:59' }) });
        assert.equal(no.body.ok, false);
      });

      it('bigger parties get a longer window (15+ -> 120 min)', async () => {
        const h = await setup();
        await book(h, { start: '16:30', size: 15 }); // 16:30-18:30
        const { body } = await h.call('POST /api/reservations/check', { user: STAFF, body: party({ start: '18:00', size: 10 }) });
        assert.equal(body.ok, false);
        assert.match(body.conflicts[0].reason, /6:30 PM/);
      });

      it('ignores other days', async () => {
        const h = await setup();
        await book(h, { date: '2026-12-29' });
        const { body } = await h.call('POST /api/reservations/check', { user: STAFF, body: party({ date: '2026-12-28' }) });
        assert.equal(body.ok, true);
      });

      it('an edit does not conflict with itself (excludeId)', async () => {
        const h = await setup();
        const { body: created } = await book(h);
        const { body } = await h.call('POST /api/reservations/check', {
          user: STAFF,
          body: { ...party(), excludeId: created.reservation.id },
        });
        assert.equal(body.ok, true);
      });
    });

    describe('validation', () => {
      it('rejects parties smaller than the 10-person minimum', async () => {
        const h = await setup();
        const res = await book(h, { size: 6 });
        assert.equal(res.status, 400);
        assert.match(res.body.error, /10\+ people/);
        assert.equal(res.body.field, 'size');
      });

      for (const [name, over, field] of [
        ['unknown table', { tables: ['T99'] }, 'tables'],
        ['no table', { tables: [] }, 'tables'],
        ['bad date', { date: '2026-02-31' }, 'date'],
        ['bad time', { start: '25:00' }, 'start'],
        ['empty name', { partyName: '  ' }, 'partyName'],
        ['bad phone', { phone: 'call me' }, 'phone'],
        ['non-integer size', { size: '12' }, 'size'],
      ]) {
        it(`rejects ${name}`, async () => {
          const h = await setup();
          const res = await book(h, over);
          assert.equal(res.status, 400);
          assert.equal(res.body.field, field);
        });
      }

      it('rejects card numbers in notes (Luhn-valid) but allows ordinary numbers', async () => {
        const h = await setup();
        const card = await book(h, { notes: 'paid with 4111 1111 1111 1111' });
        assert.equal(card.status, 400);
        const ok = await book(h, { notes: 'table for 12, call back at 7165559000' });
        assert.equal(ok.status, 201);
      });
    });

    describe('conflict override', () => {
      it('blocks without acknowledgement, saves with it, logs it, and alerts both parties', async () => {
        const h = await setup();
        const first = (await book(h, { partyName: 'First Party', tables: ['T9'] })).body.reservation;

        const blocked = await book(h, { partyName: 'Second Party', tables: ['T9'], start: '17:00' });
        assert.equal(blocked.status, 409);
        assert.match(blocked.body.conflicts[0].reason, /held by First Party/);

        const forced = await book(h, { partyName: 'Second Party', tables: ['T9'], start: '17:00' }, STAFF, {
          acknowledgeConflict: true,
        });
        assert.equal(forced.status, 201);
        assert.equal(forced.body.reservation.conflictOverride.by.sub, STAFF.sub);

        const { body } = await h.call('GET /api/reservations', { user: STAFF, query: RANGE });
        assert.equal(body.reservations.length, 2);
        assert.ok(body.reservations.every((r) => r.conflicts.length === 1));

        const entries = await h.store.listAudit(forced.body.reservation.createdAt.slice(0, 7));
        const override = entries.find((e) => e.resId === forced.body.reservation.id);
        assert.equal(override.action, 'create+override');
        assert.deepEqual(override.conflictWith, [first.id]);
        assert.equal(override.by.sub, STAFF.sub);
      });

      it('the alert clears by itself once a manager moves one party', async () => {
        const h = await setup();
        await book(h, { tables: ['T9'] });
        const second = (await book(h, { tables: ['T9'], start: '17:00', partyName: 'Second' }, STAFF, { acknowledgeConflict: true })).body
          .reservation;

        const moved = await h.call('PUT /api/reservations/{id}', {
          user: MANAGER,
          params: { id: second.id },
          body: party({ tables: ['T10'], start: '17:00', partyName: 'Second' }),
        });
        assert.equal(moved.status, 200);
        assert.equal(moved.body.reservation.conflictOverride, null);

        const { body } = await h.call('GET /api/reservations', { user: MANAGER, query: RANGE });
        assert.ok(body.reservations.every((r) => r.conflicts.length === 0));
      });
    });

    describe('edit and remove', () => {
      it('manager can edit; audit records which fields changed (names only, no values)', async () => {
        const h = await setup();
        const { body: created } = await book(h, {}, STAFF);
        const id = created.reservation.id;
        const res = await h.call('PUT /api/reservations/{id}', {
          user: MANAGER,
          params: { id },
          body: party({ partyName: 'Renamed Party', start: '19:00' }),
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.reservation.takenBy.sub, STAFF.sub); // original taker preserved
        assert.equal(res.body.reservation.updatedBy.sub, MANAGER.sub);

        const entries = await h.store.listAudit(res.body.reservation.createdAt.slice(0, 7));
        const upd = entries.find((e) => e.action === 'update');
        assert.deepEqual(upd.fields.sort(), ['partyName', 'start']);
        assert.ok(!JSON.stringify(upd).includes('Renamed'));
      });

      it('rejects a stale edit (someone else changed it first)', async () => {
        const h = await setup();
        const { body: created } = await book(h);
        const { id, updatedAt } = created.reservation;
        await h.call('PUT /api/reservations/{id}', { user: MANAGER, params: { id }, body: party({ partyName: 'First edit' }) });
        const stale = await h.call('PUT /api/reservations/{id}', {
          user: MANAGER,
          params: { id },
          body: { ...party({ partyName: 'Second edit' }), expectedUpdatedAt: updatedAt },
        });
        assert.equal(stale.status, 409);
      });

      it('remove is a soft delete: gone from lists, PII wiped, who/when kept in the audit log', async () => {
        const h = await setup();
        const { body: created } = await book(h, { partyName: 'Gone Soon' });
        const id = created.reservation.id;
        const del = await h.call('DELETE /api/reservations/{id}', { user: MANAGER, params: { id } });
        assert.equal(del.status, 200);

        const { body } = await h.call('GET /api/reservations', { user: MANAGER, query: RANGE });
        assert.equal(body.reservations.length, 0);

        const raw = await h.store.get(id);
        assert.equal(raw.status, 'deleted');
        assert.equal(raw.pii, undefined);
        assert.equal(raw.deletedBy.sub, MANAGER.sub);

        const again = await h.call('DELETE /api/reservations/{id}', { user: MANAGER, params: { id } });
        assert.equal(again.status, 404);

        const entries = await h.store.listAudit(created.reservation.createdAt.slice(0, 7));
        assert.deepEqual(entries.filter((e) => e.resId === id).map((e) => e.action).sort(), ['create', 'delete']);
      });

      it('a deleted reservation no longer blocks its table', async () => {
        const h = await setup();
        const { body: created } = await book(h, { tables: ['T9'] });
        await h.call('DELETE /api/reservations/{id}', { user: MANAGER, params: { id: created.reservation.id } });
        const { body } = await h.call('POST /api/reservations/check', { user: STAFF, body: party({ tables: ['T9'] }) });
        assert.equal(body.ok, true);
      });
    });

    describe('permissions (Level 0 vs Level 1)', () => {
      it('Level 1 can read, check and create, but is refused delete', async () => {
        const h = await setup();
        const { body: created } = await book(h, {}, STAFF);
        const id = created.reservation.id;

        assert.equal((await h.call('GET /api/reservations', { user: STAFF, query: RANGE })).status, 200);
        const del = await h.call('DELETE /api/reservations/{id}', { user: STAFF, params: { id } });
        assert.equal(del.status, 403);
        assert.equal((await h.store.get(id)).status, 'active');
      });

      it('Level 1 can edit only the reservations they took', async () => {
        const h = await setup();
        const mine = (await book(h, {}, STAFF)).body.reservation;
        const theirs = (await book(h, { tables: ['T9'], start: '19:00' }, MANAGER)).body.reservation;

        const ok = await h.call('PUT /api/reservations/{id}', {
          user: STAFF,
          params: { id: mine.id },
          body: party({ partyName: 'My Edit' }),
        });
        assert.equal(ok.status, 200);
        assert.equal(ok.body.reservation.partyName, 'My Edit');
        assert.equal(ok.body.reservation.takenBy.sub, STAFF.sub);

        const refused = await h.call('PUT /api/reservations/{id}', {
          user: STAFF,
          params: { id: theirs.id },
          body: party({ tables: ['T9'], start: '19:00', partyName: 'Hijack' }),
        });
        assert.equal(refused.status, 403);
        assert.equal(refused.body.error, 'You can only edit reservations you took');
        assert.equal((await h.call('GET /api/reservations', { user: MANAGER, query: RANGE })).body.reservations.find((r) => r.id === theirs.id).partyName, 'Amanda B');
      });

      it('a role with plain reservation:update (not :own) can edit anyone\'s', async () => {
        const h = await setup();
        const theirs = (await book(h, {}, STAFF)).body.reservation;
        const res = await h.call('PUT /api/reservations/{id}', {
          user: MANAGER,
          params: { id: theirs.id },
          body: party({ partyName: 'Manager Edit' }),
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.reservation.takenBy.sub, STAFF.sub);
      });

      it('Level 1 cannot see or manage the employee list', async () => {
        const h = await setup();
        assert.equal((await h.call('GET /api/users', { user: STAFF })).status, 403);
        assert.equal(
          (await h.call('POST /api/users', { user: STAFF, body: { email: 'x@example.com', name: 'X', role: 'level0' } })).status,
          403,
        );
        assert.equal((await h.call('GET /api/users', { user: MANAGER })).status, 200);
      });

      it('requires a signed-in user', async () => {
        const h = await setup();
        const res = await h.call('GET /api/reservations', { query: RANGE });
        assert.equal(res.status, 401);
      });
    });
  });
}
