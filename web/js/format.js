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

export const tablesLabel = (tables) => tables.join('+');

export function addDays(yyyymmdd, n) {
  const d = new Date(`${yyyymmdd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
