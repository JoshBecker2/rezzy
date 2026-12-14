import permissions from '../config/permissions.json' with { type: 'json' };
import config from '../config/restaurant.json' with { type: 'json' };
import { bugRoutes } from './handlers/bug.mjs';
import { meRoutes } from './handlers/me.mjs';
import { reservationRoutes } from './handlers/reservations.mjs';
import { userRoutes } from './handlers/users.mjs';
import { authorize } from './lib/authorize.mjs';
import { createCognito } from './lib/cognito.mjs';
import { createDynamoStore } from './lib/db.mjs';
import { createGithubReporter } from './lib/github.mjs';
import { HttpError, json, parseBody } from './lib/http.mjs';

const WITH_BODY = new Set(['POST', 'PUT', 'PATCH']);

/**
 * Builds the single Lambda handler from injected dependencies, so tests and the
 * dev server run exactly the same routing/authorization code as AWS.
 */
export function createApi(deps) {
  const all = { config, permissions, ...deps };
  const routes = [...reservationRoutes(all), ...userRoutes(all), ...meRoutes(all), ...bugRoutes(all)];
  const table = new Map(routes.map((r) => [r.route, r]));

  async function handler(event) {
    try {
      const route = table.get(event.routeKey);
      if (!route) throw new HttpError(404, 'Not found');

      const user = authorize(event, route.action, permissions);
      const method = event.routeKey.split(' ')[0];
      const out = await route.run({
        event,
        user,
        body: WITH_BODY.has(method) ? parseBody(event) : {},
        query: event.queryStringParameters ?? {},
        params: event.pathParameters ?? {},
      });
      return json(out.status ?? 200, out.body);
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.message, ...err.extra });
      console.error('Unhandled error', err); // never echo internals (or PII) to the client
      return json(500, { error: 'Something went wrong' });
    }
  }

  // Route templates, so the dev server can build API Gateway-style events.
  handler.routeKeys = [...table.keys()];
  return handler;
}

let cached;
/** Lambda entry point. Dependencies are built once per container. */
export async function handler(event) {
  cached ??= createApi({
    store: await createDynamoStore(),
    cognito: await createCognito(),
    reporter: createGithubReporter(),
  });
  return cached(event);
}
