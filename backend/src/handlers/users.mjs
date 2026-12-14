import { adminRoleKeys, canGrantRole } from '../lib/authorize.mjs';
import { HttpError } from '../lib/http.mjs';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const bad = (field, message) => new HttpError(400, message, { field });

function cleanName(v) {
  const name = typeof v === 'string' ? v.trim() : '';
  if (!name || name.length > 60) throw bad('name', 'Enter a name (60 characters max)');
  return name;
}

export function userRoutes({ cognito, permissions }) {
  const adminKeys = adminRoleKeys(permissions);
  const roleList = Object.entries(permissions.roles).map(([key, r]) => ({ key, label: r.label }));

  const assertRole = (user, role) => {
    if (typeof role !== 'string' || !permissions.roles[role]) throw bad('role', 'Choose a valid role');
    if (!canGrantRole(user.groups, role, permissions)) throw new HttpError(403, 'You cannot assign that role');
  };

  /** Never let the app end up with no admin (or let someone lock themselves out). */
  async function guardTarget(user, id, { removing, nextRole }) {
    const all = await cognito.list();
    const target = all.find((u) => u.id === id);
    if (!target) throw new HttpError(404, 'User not found');
    if (target.sub === user.sub || target.id === user.sub) {
      throw new HttpError(400, "You can't change or remove your own account here");
    }
    const wasAdmin = adminKeys.includes(target.role);
    const staysAdmin = !removing && adminKeys.includes(nextRole ?? target.role);
    if (wasAdmin && !staysAdmin) {
      const otherAdmins = all.filter((u) => u.id !== id && u.enabled && adminKeys.includes(u.role));
      if (otherAdmins.length === 0) throw new HttpError(409, 'There must be at least one manager');
    }
    // Hand out/modify only roles the caller could grant themselves.
    if (target.role && !canGrantRole(user.groups, target.role, permissions)) {
      throw new HttpError(403, 'You cannot modify a user with higher permissions than yours');
    }
    return target;
  }

  return [
    {
      route: 'GET /api/users',
      action: 'user:list',
      async run() {
        const users = await cognito.list();
        users.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
        return { body: { users, roles: roleList } };
      },
    },

    {
      route: 'POST /api/users',
      action: 'user:invite',
      async run({ user, body }) {
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!EMAIL.test(email) || email.length > 120) throw bad('email', 'Enter a valid email address');
        const name = cleanName(body.name);
        assertRole(user, body.role);
        const created = await cognito.create({ email, name, role: body.role });
        return { status: 201, body: { user: created } };
      },
    },

    {
      route: 'PATCH /api/users/{id}',
      action: 'user:update',
      async run({ user, body, params }) {
        const id = decodeURIComponent(params.id);
        if (body.role === undefined && body.name === undefined) throw new HttpError(400, 'Nothing to update');
        if (body.role !== undefined) assertRole(user, body.role);
        await guardTarget(user, id, { removing: false, nextRole: body.role });
        if (body.name !== undefined) await cognito.rename(id, cleanName(body.name));
        if (body.role !== undefined) await cognito.setRole(id, body.role);
        return { body: { ok: true } };
      },
    },

    {
      route: 'DELETE /api/users/{id}',
      action: 'user:delete',
      async run({ user, params }) {
        const id = decodeURIComponent(params.id);
        await guardTarget(user, id, { removing: true });
        await cognito.remove(id);
        return { body: { ok: true } };
      },
    },
  ];
}
