import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextUp, sameNumberBookings } from '../../web/js/bookings.js';

const res = (id, partyName, date, start, phone = '(716) 555-0100') => ({ id, partyName, date, start, phone, tables: ['T1'], size: 10 });
const now = { date: '2026-12-15', time: '18:00' };

describe('nextUp', () => {
  it('is empty when nothing is still to come', () => {
    assert.deepEqual(nextUp([], now), []);
    assert.deepEqual(nextUp([res('a', 'Early', '2026-12-15', '12:00'), res('b', 'Yesterday', '2026-12-14', '19:00')], now), []);
  });

  it('returns the single next reservation, skipping ones whose time has passed', () => {
    const list = [res('a', 'Lunch', '2026-12-15', '12:00'), res('b', 'Dinner', '2026-12-15', '19:00'), res('c', 'Later', '2026-12-15', '20:00')];
    assert.deepEqual(nextUp(list, now).map((r) => r.id), ['b']);
  });

  it('returns every reservation that starts at the same next time', () => {
    const list = [
      res('a', 'Lunch', '2026-12-15', '12:00'),
      res('c', 'Zed', '2026-12-15', '19:00'),
      res('b', 'Adams', '2026-12-15', '19:00'),
      res('d', 'Later', '2026-12-15', '20:00'),
    ];
    // both parties at 7:00 PM, ordered by name so the card never reshuffles on reload
    assert.deepEqual(nextUp(list, now).map((r) => r.partyName), ['Adams', 'Zed']);
  });

  it('does not group the same clock time on different days', () => {
    const list = [res('a', 'Tomorrow', '2026-12-16', '19:00'), res('b', 'Tonight', '2026-12-15', '19:00')];
    assert.deepEqual(nextUp(list, now).map((r) => r.id), ['b']);
  });

  it('counts a reservation starting exactly now, and finds the next day when today is done', () => {
    assert.deepEqual(nextUp([res('a', 'Now', '2026-12-15', '18:00')], now).map((r) => r.id), ['a']);
    assert.deepEqual(nextUp([res('a', 'Tomorrow', '2026-12-16', '17:00')], now).map((r) => r.id), ['a']);
  });

  it('does not depend on the order it is given', () => {
    const list = [res('d', 'Later', '2026-12-15', '20:00'), res('b', 'Adams', '2026-12-15', '19:00'), res('c', 'Zed', '2026-12-15', '19:00')];
    assert.deepEqual(nextUp(list, now).map((r) => r.partyName), ['Adams', 'Zed']);
  });
});

describe('sameNumberBookings', () => {
  const book = [
    res('a', 'Okafor', '2026-12-16', '19:00', '(716) 635-9500'),
    res('b', 'Delgado', '2026-12-17', '18:00', '+1 716 635 9500'),
    res('c', 'Other', '2026-12-17', '18:00', '(716) 111-2222'),
  ];

  it('finds other bookings on the same number however either is written', () => {
    assert.deepEqual(sameNumberBookings(book, '716-635-9500').map((r) => r.id), ['a', 'b']);
    assert.deepEqual(sameNumberBookings(book, '+1 (716) 635-9500').map((r) => r.id), ['a', 'b']);
  });

  it('warns even when the names differ (double calling under another name)', () => {
    const hits = sameNumberBookings(book, '(716) 635-9500');
    assert.deepEqual(hits.map((r) => r.partyName), ['Okafor', 'Delgado']);
  });

  it('does not match a different number or a half-typed one', () => {
    assert.deepEqual(sameNumberBookings(book, '(716) 635-9501'), []);
    assert.deepEqual(sameNumberBookings(book, '(716) 635'), []);
    assert.deepEqual(sameNumberBookings(book, ''), []);
  });

  it('ignores the reservation being edited', () => {
    assert.deepEqual(sameNumberBookings(book, '(716) 635-9500', 'a').map((r) => r.id), ['b']);
    assert.deepEqual(sameNumberBookings(book, '(716) 111-2222', 'c'), []);
  });
});
