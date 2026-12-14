import defaultPermissions from '../../config/permissions.json' with { type: 'json' };
import { HttpError } from './http.mjs';

/**
 * User directory used by the Settings screen. Two implementations share one
 * shape: Cognito (AWS) and an in-memory twin (dev server and tests).
 *
 *   list()                       -> [{ id, sub, email, name, role, enabled, status }]
 *   create({ email, name, role }) -> user   (Cognito emails a temporary password)
 *   setRole(id, role) / rename(id, name) / remove(id)
 */

const attr = (user, name) => (user.Attributes ?? user.UserAttributes ?? []).find((a) => a.Name === name)?.Value ?? null;

export async function createCognito({
  userPoolId = process.env.USER_POOL_ID,
  permissions = defaultPermissions,
} = {}) {
  const c = await import('@aws-sdk/client-cognito-identity-provider');
  const client = new c.CognitoIdentityProviderClient({});
  const roleKeys = Object.keys(permissions.roles);

  async function pages(Command, input, field) {
    const out = [];
    let token;
    do {
      const res = await client.send(new Command({ ...input, NextToken: token }));
      out.push(...(res[field] ?? []));
      token = res.NextToken;
    } while (token);
    return out;
  }

  const shape = (u, role) => ({
    id: u.Username,
    sub: attr(u, 'sub'),
    email: attr(u, 'email'),
    name: attr(u, 'name') ?? attr(u, 'email'),
    role: role ?? null,
    enabled: u.Enabled !== false,
    status: u.UserStatus === 'FORCE_CHANGE_PASSWORD' ? 'invited' : 'active',
  });

  return {
    async list() {
      const users = await pages(c.ListUsersCommand, { UserPoolId: userPoolId, Limit: 60 }, 'Users');
      const roleById = new Map();
      for (const key of roleKeys) {
        const members = await pages(c.ListUsersInGroupCommand, { UserPoolId: userPoolId, GroupName: key, Limit: 60 }, 'Users');
        for (const m of members) roleById.set(m.Username, key);
      }
      return users.map((u) => shape(u, roleById.get(u.Username)));
    },

    async create({ email, name, role }) {
      let created;
      try {
        created = await client.send(
          new c.AdminCreateUserCommand({
            UserPoolId: userPoolId,
            Username: email,
            DesiredDeliveryMediums: ['EMAIL'],
            UserAttributes: [
              { Name: 'email', Value: email },
              { Name: 'email_verified', Value: 'true' },
              { Name: 'name', Value: name },
            ],
          }),
        );
      } catch (err) {
        if (err?.name === 'UsernameExistsException') throw new HttpError(409, 'That email is already invited');
        throw err;
      }
      const username = created.User.Username;
      try {
        await client.send(new c.AdminAddUserToGroupCommand({ UserPoolId: userPoolId, Username: username, GroupName: role }));
      } catch (err) {
        // Don't leave an account with no role behind.
        await client.send(new c.AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: username })).catch(() => {});
        throw err;
      }
      return shape(created.User, role);
    },

    async setRole(id, role) {
      const groups = await pages(c.AdminListGroupsForUserCommand, { UserPoolId: userPoolId, Username: id }, 'Groups');
      const current = groups.map((g) => g.GroupName);
      if (!current.includes(role)) {
        await client.send(new c.AdminAddUserToGroupCommand({ UserPoolId: userPoolId, Username: id, GroupName: role }));
      }
      for (const g of current.filter((g) => g !== role && roleKeys.includes(g))) {
        await client.send(new c.AdminRemoveUserFromGroupCommand({ UserPoolId: userPoolId, Username: id, GroupName: g }));
      }
    },

    async rename(id, name) {
      await client.send(
        new c.AdminUpdateUserAttributesCommand({ UserPoolId: userPoolId, Username: id, UserAttributes: [{ Name: 'name', Value: name }] }),
      );
    },

    async remove(id) {
      await client.send(new c.AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: id }));
    },
  };
}

/** In-memory twin for the dev server and tests. */
export function createMemoryCognito(seed = []) {
  const users = seed.map((u) => ({ enabled: true, status: 'active', ...u }));
  let n = users.length;
  const find = (id) => {
    const u = users.find((x) => x.id === id);
    if (!u) throw new HttpError(404, 'User not found');
    return u;
  };
  return {
    users,
    async list() {
      return users.map((u) => ({ ...u }));
    },
    async create({ email, name, role }) {
      if (users.some((u) => u.email === email)) throw new HttpError(409, 'That email is already invited');
      n += 1;
      const u = { id: `mem-${n}`, sub: `mem-${n}`, email, name, role, enabled: true, status: 'invited' };
      users.push(u);
      return { ...u };
    },
    async setRole(id, role) {
      find(id).role = role;
    },
    async rename(id, name) {
      find(id).name = name;
    },
    async remove(id) {
      users.splice(users.indexOf(find(id)), 1);
    },
  };
}
