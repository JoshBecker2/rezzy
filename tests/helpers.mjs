import config from './fixtures/restaurant.json' with { type: 'json' };
import permissions from '../backend/config/permissions.json' with { type: 'json' };
import { createApi } from '../backend/src/api.mjs';
import { createMemoryCognito } from '../backend/src/lib/cognito.mjs';
import { createDynamoStore, createMemoryStore, ensureLocalTable } from '../backend/src/lib/db.mjs';
import { useLocalKey } from '../backend/src/lib/crypto.mjs';

export { config, permissions };

export const MANAGER = { sub: 'u-manager', name: 'Maya Manager', email: 'maya@example.com', groups: ['level0'] };
export const STAFF = { sub: 'u-staff', name: 'Adam Staff', email: 'adam@example.com', groups: ['level1'] };
export const NOBODY = { sub: 'u-none', name: 'No Role', email: 'none@example.com', groups: [] };

/** Build an API Gateway HTTP API (v2)-shaped event, as the JWT authorizer would deliver it. */
export function event(routeKey, { user, body, query, params } = {}) {
  return {
    routeKey,
    queryStringParameters: query,
    pathParameters: params,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: user
      ? {
          authorizer: {
            jwt: {
              claims: {
                sub: user.sub,
                email: user.email,
                name: user.name,
                'cognito:groups': `[${user.groups.join(' ')}]`,
              },
            },
          },
        }
      : {},
  };
}

export function makeHarness({ store = createMemoryStore(), reporter = null, now } = {}) {
  useLocalKey();
  const cognito = createMemoryCognito([
    { id: MANAGER.sub, sub: MANAGER.sub, email: MANAGER.email, name: MANAGER.name, role: 'level0' },
    { id: STAFF.sub, sub: STAFF.sub, email: STAFF.email, name: STAFF.name, role: 'level1' },
  ]);
  const handler = createApi({ store, cognito, reporter, now, config });
  const call = async (routeKey, opts) => {
    const res = await handler(event(routeKey, opts));
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  return { store, cognito, handler, call };
}

/** A valid reservation body; override fields per test. */
export const party = (over = {}) => ({
  partyName: 'Amanda B',
  phone: '(716) 635-9500',
  date: '2026-12-28',
  start: '16:30',
  tables: ['T10'],
  size: 12,
  notes: '',
  ...over,
});

/** Try to reach DynamoDB Local; null if Docker/db isn't up so integration tests skip cleanly. */
export async function tryDynamoLocal() {
  const endpoint = process.env.DYNAMO_ENDPOINT ?? 'http://127.0.0.1:8000';
  const store = await createDynamoStore({ endpoint, tableName: `rezzy-test-${Date.now()}` });
  try {
    await ensureLocalTable(store);
    return store;
  } catch {
    return null;
  }
}
