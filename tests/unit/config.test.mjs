import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import config from '../../backend/config/restaurant.json' with { type: 'json' };
import { toMinutes } from '../../backend/src/lib/time.mjs';

// Guards the real, user-edited floor plan: a typo here would break every booking.
describe('backend/config/restaurant.json', () => {
  it('has unique tables; capacity is optional but must be a positive integer when given', () => {
    const ids = config.tables.map((t) => t.id);
    assert.equal(new Set(ids).size, ids.length, 'duplicate table id');
    assert.ok(ids.length > 0);
    for (const t of config.tables) {
      if (t.capacity !== undefined) assert.ok(Number.isInteger(t.capacity) && t.capacity > 0, `${t.id} capacity`);
    }
  });

  it('opens before it closes, both as HH:mm', () => {
    for (const k of ['openTime', 'closeTime']) assert.match(config[k], /^([01]\d|2[0-3]):[0-5]\d$/, k);
    assert.ok(toMinutes(config.openTime) < toMinutes(config.closeTime));
  });

  it('duration bands cover minPartySize..maxPartySize with no gaps or overlaps', () => {
    const bands = [...config.durationBands].sort((a, b) => a.minSize - b.minSize);
    assert.equal(bands[0].minSize, config.minPartySize, 'first band must start at minPartySize');
    for (let i = 1; i < bands.length; i++) assert.equal(bands[i].minSize, bands[i - 1].maxSize + 1, 'gap/overlap');
    assert.ok(bands.at(-1).maxSize >= config.maxPartySize, 'last band must reach maxPartySize');
    for (const b of bands) assert.ok(b.minutes > 0);
  });
});
