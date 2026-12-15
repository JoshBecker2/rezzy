import defaultPermissions from '../../config/permissions.json' with { type: 'json' };
import { HttpError } from './http.mjs';

/**
 * Cognito groups arrive from the HTTP API JWT authorizer either as an array
 * or as a string like "[level0 level1]".
 */
export function parseGroups(raw) {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw !== 'string') return [];
  return raw
    .replace(/^\[|\]$/g, '')
    .split(/[\s,]+/)
    .filter(Boolean);
}

/** "*" matches everything, "ns:*" matches the namespace, otherwise exact match. */
export function matches(pattern, action) {
  if (pattern === '*') return true;
  if (pattern.endsWith(':*')) return action.startsWith(pattern.slice(0, -1));
  return pattern === action;
}

/** Union of everything the user's roles allow. Unknown groups grant nothing. */
export function allowedPatterns(groups, permissions = defaultPermissions) {
  const out = new Set();
  for (const g of groups) {
    for (const p of permissions.roles[g]?.allow ?? []) out.add(p);
  }
  return [...out];
}

export function can(groups, action, permissions = defaultPermissions) {
  return allowedPatterns(groups, permissions).some((p) => matches(p, action));
}

/** Resolve a { action: boolean } map for every known action (sent to the UI). */
export function capabilityMap(groups, permissions = defaultPermissions) {
  return Object.fromEntries(permissions.actions.map((a) => [a, can(groups, a, permissions)]));
}

/** Roles whose allow-list includes "*" - used to protect the last admin. */
export function adminRoleKeys(permissions = defaultPermissions) {
  return Object.keys(permissions.roles).filter((k) => permissions.roles[k].allow.includes('*'));
}

/**
 * A caller may hand out a role only if they already hold every permission it
 * grants, so a partly-privileged role can never be used to escalate.
 */
export function canGrantRole(callerGroups, roleKey, permissions = defaultPermissions) {
  const role = permissions.roles[roleKey];
  if (!role) return false;
  const mine = allowedPatterns(callerGroups, permissions);
  if (mine.includes('*')) return true;
  return role.allow.every(
    (p) => mine.includes(p) || mine.some((m) => m.endsWith(':*') && p !== '*' && p.startsWith(m.slice(0, -1))),
  );
}

export function roleOf(groups, permissions = defaultPermissions) {
  const key = groups.find((g) => permissions.roles[g]);
  return key ? { key, label: permissions.roles[key].label } : null;
}

/** Identify the caller from the verified JWT claims. Throws 401 if absent. */
export function identify(event, permissions = defaultPermissions) {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims?.sub) throw new HttpError(401, 'Not signed in');
  const groups = parseGroups(claims['cognito:groups']);
  return {
    sub: claims.sub,
    email: claims.email ?? null,
    name: claims.name || (claims.email ? String(claims.email).split('@')[0] : 'Unknown'),
    groups,
    role: roleOf(groups, permissions),
  };
}

/** Throws 403 unless the caller may perform `action` (or any one of them, if an array is given). */
export function authorize(event, action, permissions = defaultPermissions) {
  const user = identify(event, permissions);
  const actions = [action].flat().filter(Boolean);
  if (actions.length && !actions.some((a) => can(user.groups, a, permissions))) {
    throw new HttpError(403, 'You do not have permission to do that');
  }
  return user;
}
