import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  adminRoleKeys,
  can,
  canGrantRole,
  capabilityMap,
  matches,
  parseGroups,
} from '../../backend/src/lib/authorize.mjs';
import { containsCardNumber, luhnValid } from '../../backend/src/lib/cardGuard.mjs';
import { conflictsByReservation, durationFor, findConflicts } from '../../backend/src/lib/conflict.mjs';
import { decryptJson, encryptJson, useLocalKey } from '../../backend/src/lib/crypto.mjs';
import { addDays, fmt12, nowIn } from '../../backend/src/lib/time.mjs';
import { config, permissions } from '../helpers.mjs';

describe('permissions (JSON-composable)', () => {
  it('parses Cognito group claims in both shapes', () => {
    assert.deepEqual(parseGroups('[level0 level1]'), ['level0', 'level1']);
    assert.deepEqual(parseGroups(['level1']), ['level1']);
    assert.deepEqual(parseGroups(undefined), []);
  });

  it('matches exact, namespace and global wildcards', () => {
    assert.ok(matches('*', 'anything:at-all'));
    assert.ok(matches('user:*', 'user:invite'));
    assert.ok(!matches('user:*', 'reservation:read'));
    assert.ok(!matches('reservation:read', 'reservation:update'));
  });

  it('Level 0 can do everything; Level 1 cannot edit, delete or manage users', () => {
    for (const a of permissions.actions) assert.ok(can(['level0'], a), `level0 ${a}`);
    assert.ok(can(['level1'], 'reservation:create'));
    for (const a of ['reservation:update', 'reservation:delete', 'user:list', 'user:invite', 'user:update', 'user:delete']) {
      assert.ok(!can(['level1'], a), `level1 must not ${a}`);
    }
  });

  it('unknown or missing groups grant nothing', () => {
    assert.ok(!can([], 'reservation:read'));
    assert.ok(!can(['mystery'], 'reservation:read'));
  });

  it('changing the JSON changes behaviour - no code edits needed', () => {
    const custom = structuredClone(permissions);
    custom.roles.level1.allow.push('reservation:update');
    custom.roles.host = { label: 'Host', allow: ['reservation:read'] };
    assert.ok(can(['level1'], 'reservation:update', custom));
    assert.ok(can(['host'], 'reservation:read', custom));
    assert.ok(!can(['host'], 'reservation:create', custom));
    assert.equal(capabilityMap(['host'], custom)['reservation:read'], true);
  });

  it('a partly-privileged role cannot hand out roles above its own', () => {
    const custom = structuredClone(permissions);
    custom.roles.lead = { label: 'Lead', allow: ['reservation:*', 'user:invite', 'bug:report'] };
    assert.ok(canGrantRole(['level0'], 'level0', custom));
    assert.ok(canGrantRole(['lead'], 'level1', custom)); // lead already holds everything level1 has
    custom.roles.runner = { label: 'Runner', allow: ['reservation:read'] };
    assert.ok(!canGrantRole(['runner'], 'level1', custom)); // can't grant what you don't hold
    assert.ok(!canGrantRole(['lead'], 'level0', custom));
    assert.deepEqual(adminRoleKeys(custom), ['level0']);
  });
});

describe('card guard', () => {
  it('validates Luhn', () => {
    assert.ok(luhnValid('4111111111111111'));
    assert.ok(!luhnValid('4111111111111112'));
  });
  it('flags card numbers, with or without separators', () => {
    assert.ok(containsCardNumber('4111111111111111'));
    assert.ok(containsCardNumber('card 4111-1111-1111-1111 exp'));
    assert.ok(containsCardNumber('3782 822463 10005')); // 15-digit Amex
  });
  it('leaves ordinary text and phone numbers alone', () => {
    assert.ok(!containsCardNumber('party of 12, call 716-635-9500'));
    assert.ok(!containsCardNumber('4111111111111112'));
    assert.ok(!containsCardNumber(''));
  });
});

describe('conflict logic', () => {
  const r = (over) => ({ id: 'a', date: '2026-12-28', start: '16:30', durationMin: 90, tables: ['T9'], size: 12, ...over });

  it('picks duration from the size bands', () => {
    assert.equal(durationFor(10, config), 90);
    assert.equal(durationFor(14, config), 90);
    assert.equal(durationFor(15, config), 120);
    assert.equal(durationFor(60, config), 120);
  });

  it('requires a shared table AND overlapping time', () => {
    assert.equal(findConflicts(r({ id: 'b', tables: ['T10'] }), [r()]).length, 0);
    assert.equal(findConflicts(r({ id: 'b', start: '18:00' }), [r()]).length, 0);
    assert.equal(findConflicts(r({ id: 'b', start: '17:00' }), [r()]).length, 1);
  });

  it('computes list-wide conflicts symmetrically', () => {
    const list = [r({ id: 'a' }), r({ id: 'b', start: '17:00' }), r({ id: 'c', start: '20:00' })];
    const map = conflictsByReservation(list);
    assert.deepEqual([...map.keys()].sort(), ['a', 'b']);
    assert.equal(map.get('a')[0].withId, 'b');
    assert.equal(map.get('b')[0].withId, 'a');
  });
});

describe('time helpers', () => {
  it('formats 12-hour times', () => {
    assert.equal(fmt12('16:30'), '4:30 PM');
    assert.equal(fmt12('00:05'), '12:05 AM');
    assert.equal(fmt12('12:00'), '12:00 PM');
  });
  it('reads wall-clock time in the restaurant timezone', () => {
    const t = nowIn('America/New_York', new Date('2026-12-29T02:30:00Z')); // 9:30 PM EST on the 28th
    assert.deepEqual(t, { date: '2026-12-28', time: '21:30' });
  });
  it('adds days across month boundaries', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  });
});

describe('PII encryption', () => {
  it('round-trips and never contains plaintext', async () => {
    useLocalKey();
    const blob = await encryptJson({ partyName: 'Secret Person', phone: '7165559500' });
    assert.ok(!blob.includes('Secret'));
    assert.deepEqual(await decryptJson(blob), { partyName: 'Secret Person', phone: '7165559500' });
  });
  it('a different key cannot open it', async () => {
    useLocalKey();
    const blob = await encryptJson({ x: 1 });
    useLocalKey();
    await assert.rejects(() => decryptJson(blob));
  });
  it('tampering is detected', async () => {
    useLocalKey();
    const blob = await encryptJson({ x: 1 });
    const flipped = blob.slice(0, -4) + (blob.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    await assert.rejects(() => decryptJson(flipped));
  });
});
