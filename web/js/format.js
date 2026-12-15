/** 16:30 -> "4:30 PM" */
export function fmt12(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** 2026-12-28 -> "Mon 12/28/26" */
export function fmtDate(yyyymmdd) {
  const [y, m, d] = yyyymmdd.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  return `${dow} ${m}/${d}/${String(y).slice(2)}`;
}

export const telHref = (phone) => `tel:${String(phone).replace(/[^\d+]/g, '')}`;

export const digits = (s) => String(s ?? '').replace(/\D/g, '');

/**
 * Format a phone number as it is typed, and for display.
 * US numbers (optionally with a leading 1 / +1) become "(716) 635-9500" / "+1 (716) 635-9500".
 * Anything else (international "+44 ...", more digits than a US number) is left exactly as typed.
 * The result depends only on the digits, so deleting a character never gets "stuck" on punctuation.
 */
export function formatPhone(raw) {
  const text = String(raw ?? '').trim();
  const d = digits(text);
  if (!d) return '';
  if (text.startsWith('+') && d[0] !== '1') return text;
  const us = (n) => {
    if (n.length <= 3) return n;
    if (n.length <= 6) return `(${n.slice(0, 3)}) ${n.slice(3)}`;
    return `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}`;
  };
  if (d[0] === '1' && !text.startsWith('(')) {
    if (d.length > 11) return text;
    return d.length === 1 ? '+1' : `+1 ${us(d.slice(1))}`;
  }
  if (d.length > 10) return text;
  return us(d);
}

/**
 * The part of a phone number that identifies the line, for spotting the same number written two ways
 * ("716-635-9500" vs "+1 (716) 635-9500"). A leading US country code is dropped; anything shorter than
 * a plain 7-digit number gives '' (nothing worth comparing yet).
 */
export function phoneKey(raw) {
  let d = digits(raw);
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length >= 7 ? d : '';
}

export const tablesLabel =(tables) => tables.join('+');

export function addDays(yyyymmdd, n) {
  const d = new Date(`${yyyymmdd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
