import { phoneKey } from './format.js';

/**
 * Everything that is the "next up": the first upcoming time slot, with every reservation that starts
 * at that same date and time (two parties can arrive together). `now` is `{ date, time }` from the
 * server, in the restaurant's timezone. Returns [] when nothing is still to come.
 */
export function nextUp(reservations, now) {
  const nowKey = `${now.date}T${now.time}`;
  const key = (r) => `${r.date}T${r.start}`;
  const coming = reservations.filter((r) => key(r) >= nowKey);
  if (!coming.length) return [];
  const first = coming.reduce((a, b) => (key(b) < key(a) ? b : a));
  return coming.filter((r) => key(r) === key(first)).sort((a, b) => a.partyName.localeCompare(b.partyName));
}

/**
 * Upcoming reservations that already use this phone number (same line however it is written), so the
 * form can warn about a double call or a repeat booking. Advisory only. `excludeId` is the reservation
 * being edited, which must not match itself.
 */
export function sameNumberBookings(reservations, phone, excludeId) {
  const key = phoneKey(phone);
  if (!key) return [];
  return reservations.filter((r) => r.id !== excludeId && phoneKey(r.phone) === key);
}
