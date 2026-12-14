import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tryDynamoLocal } from '../helpers.mjs';
import { reservationSuite } from '../suites/reservations.mjs';

// Needs DynamoDB Local:  npm run db:up   (Docker). Skips cleanly if it isn't reachable.
const probe = await tryDynamoLocal();

if (!probe) {
  describe('reservations (DynamoDB Local)', () => {
    it('skipped: DynamoDB Local not reachable at http://127.0.0.1:8000 (run `npm run db:up`)', { skip: true }, () => {});
  });
} else {
  // Fresh table per test so scenarios stay independent.
  reservationSuite('DynamoDB Local', tryDynamoLocal);

  describe('DynamoDB specifics', () => {
    it('a stale concurrent write is rejected by the transaction condition', async () => {
      const store = await tryDynamoLocal();
      const base = {
        id: 'r1', status: 'active', date: '2026-12-28', start: '16:30', durationMin: 90,
        tables: ['T9'], size: 12, pii: 'v1:local:x', takenBy: { sub: 's', name: 'n' },
        createdAt: '2026-12-14T10:00:00.000Z', updatedAt: '2026-12-14T10:00:00.000Z',
      };
      await store.create(base, { action: 'create', resId: 'r1', by: base.takenBy });
      await store.replace({ ...base, updatedAt: '2026-12-14T10:01:00.000Z' }, base.updatedAt, { action: 'update', resId: 'r1', by: base.takenBy });
      await assert.rejects(
        () => store.replace({ ...base, updatedAt: '2026-12-14T10:02:00.000Z' }, base.updatedAt, { action: 'update', resId: 'r1', by: base.takenBy }),
        (err) => err.status === 409,
      );
      // The rejected transaction must not leave an orphan audit entry behind.
      const audit = await store.listAudit('2026-12');
      assert.equal(audit.filter((a) => a.action === 'update').length, 1);
    });

    it('range queries use the sparse index and exclude soft-deleted items', async () => {
      const store = await tryDynamoLocal();
      const mk = (id, date, status = 'active') => ({
        id, status, date, start: '18:00', durationMin: 90, tables: ['T9'], size: 10,
        pii: 'v1:local:x', takenBy: { sub: 's', name: 'n' },
        createdAt: '2026-12-14T10:00:00.000Z', updatedAt: '2026-12-14T10:00:00.000Z',
      });
      await store.create(mk('a', '2026-12-10'), { action: 'create', resId: 'a', by: { sub: 's', name: 'n' } });
      await store.create(mk('b', '2026-12-20'), { action: 'create', resId: 'b', by: { sub: 's', name: 'n' } });
      await store.create(mk('c', '2027-01-05'), { action: 'create', resId: 'c', by: { sub: 's', name: 'n' } });
      await store.create(mk('d', '2026-12-20', 'deleted'), { action: 'create', resId: 'd', by: { sub: 's', name: 'n' } });
      const ids = (await store.listRange('2026-12-15', '2026-12-31')).map((i) => i.id);
      assert.deepEqual(ids, ['b']);
    });
  });
}
