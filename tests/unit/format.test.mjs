import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatPhone, phoneKey } from '../../web/js/format.js';

describe('phoneKey', () => {
  it('matches the same number however it is written', () => {
    const k = phoneKey('7166359500');
    for (const raw of ['(716) 635-9500', '716-635-9500', '+1 (716) 635-9500', '1 716 635 9500']) {
      assert.equal(phoneKey(raw), k, raw);
    }
    assert.notEqual(phoneKey('(716) 635-9501'), k);
  });

  it('gives nothing to compare until there are enough digits', () => {
    assert.equal(phoneKey(''), '');
    assert.equal(phoneKey('(716) 63'), '');
  });
});

describe('formatPhone', () => {
  it('formats a 10-digit US number however it was typed', () => {
    for (const raw of ['7166359500', '716-635-9500', '716.635.9500', '(716)635 9500', ' 716 635 9500 ']) {
      assert.equal(formatPhone(raw), '(716) 635-9500', raw);
    }
  });

  it('builds up progressively while typing and never gets stuck deleting', () => {
    const steps = ['7', '71', '716', '7166', '71663', '716635', '7166359', '71663595', '716635950', '7166359500'];
    const want = ['7', '71', '716', '(716) 6', '(716) 63', '(716) 635', '(716) 635-9', '(716) 635-95', '(716) 635-950', '(716) 635-9500'];
    steps.forEach((s, i) => assert.equal(formatPhone(s), want[i]));
    // deleting back through the formatted text yields the shorter formatted text
    assert.equal(formatPhone('(716) 635-'), '(716) 635');
    assert.equal(formatPhone('(716) '), '716');
    assert.equal(formatPhone('(716'), '716');
  });

  it('keeps a leading 1 / +1 as a country code', () => {
    assert.equal(formatPhone('17166359500'), '+1 (716) 635-9500');
    assert.equal(formatPhone('+1 716 635 9500'), '+1 (716) 635-9500');
    assert.equal(formatPhone('+1 (716) 635-9500'), '+1 (716) 635-9500');
  });

  it('leaves international and over-long numbers exactly as typed', () => {
    assert.equal(formatPhone('+44 20 7946 0958'), '+44 20 7946 0958');
    assert.equal(formatPhone('716635950012345'), '716635950012345');
  });

  it('handles empty values', () => {
    assert.equal(formatPhone(''), '');
    assert.equal(formatPhone(null), '');
    assert.equal(formatPhone('abc'), '');
  });
});
