import { capabilityMap } from '../lib/authorize.mjs';
import { nowIn } from '../lib/time.mjs';

export function meRoutes({ config, permissions, now = () => new Date() }) {
  return [
    {
      route: 'GET /api/me',
      action: null, // any signed-in user
      async run({ user }) {
        return {
          body: {
            user: { sub: user.sub, name: user.name, email: user.email, role: user.role },
            // The UI only hides/shows things from this map. The server enforces it again on every call.
            can: capabilityMap(user.groups, permissions),
            restaurant: {
              name: config.name,
              timezone: config.timezone,
              minPartySize: config.minPartySize,
              maxPartySize: config.maxPartySize,
              openTime: config.openTime,
              closeTime: config.closeTime,
              tables: config.tables,
            },
            now: nowIn(config.timezone, now()),
          },
        };
      },
    },
  ];
}
