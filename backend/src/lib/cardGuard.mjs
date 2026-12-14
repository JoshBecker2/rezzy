/** Luhn checksum over a string of digits. */
export function luhnValid(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * True when the text appears to contain a payment card number: 13-19 digits
 * (optionally separated by spaces or dashes) that pass the Luhn check.
 */
export function containsCardNumber(text) {
  if (typeof text !== 'string') return false;
  const runs = text.match(/\d(?:[ -]?\d){12,18}/g) ?? [];
  return runs.some((run) => luhnValid(run.replace(/\D/g, '')));
}
