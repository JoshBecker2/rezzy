import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MANAGER, NOBODY, STAFF, makeHarness } from '../helpers.mjs';

describe('GET /api/me', () => {
  it('tells the UI exactly what each role can do', async () => {
    const h = makeHarness();
    const m = (await h.call('GET /api/me', { user: MANAGER })).body;
    assert.equal(m.can['reservation:update'], true);
    assert.equal(m.can['user:invite'], true);
    assert.equal(m.user.role.label, 'Manager');

    const s = (await h.call('GET /api/me', { user: STAFF })).body;
    assert.equal(s.can['reservation:create'], true);
    assert.equal(s.can['reservation:update'], false);
    assert.equal(s.can['reservation:update:own'], true);
    assert.equal(m.can['reservation:update:own'], true);
    assert.equal(s.can['user:list'], false);
    assert.equal(s.restaurant.minPartySize, 10);
    assert.ok(s.restaurant.tables.length > 0);
  });

  it('a user with no role gets no abilities', async () => {
    const h = makeHarness();
    const n = (await h.call('GET /api/me', { user: NOBODY })).body;
    assert.equal(n.user.role, null);
    assert.ok(Object.values(n.can).every((v) => v === false));
    assert.equal((await h.call('GET /api/reservations', { user: NOBODY })).status, 403);
  });
});

describe('user management', () => {
  it('manager invites a user with a role; duplicates are refused', async () => {
    const h = makeHarness();
    const body = { email: 'New.Hire@Example.com', name: 'New Hire', role: 'level1' };
    const res = await h.call('POST /api/users', { user: MANAGER, body });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.email, 'new.hire@example.com');
    assert.equal(res.body.user.status, 'invited');
    assert.equal((await h.call('POST /api/users', { user: MANAGER, body })).status, 409);
  });

  it('validates email, name and role', async () => {
    const h = makeHarness();
    const bad = async (b) => (await h.call('POST /api/users', { user: MANAGER, body: b })).body.field;
    assert.equal(await bad({ email: 'nope', name: 'A', role: 'level1' }), 'email');
    assert.equal(await bad({ email: 'a@b.co', name: '', role: 'level1' }), 'name');
    assert.equal(await bad({ email: 'a@b.co', name: 'A', role: 'superuser' }), 'role');
  });

  it('manager can change a role and remove an employee', async () => {
    const h = makeHarness();
    const patch = await h.call('PATCH /api/users/{id}', { user: MANAGER, params: { id: STAFF.sub }, body: { role: 'level0' } });
    assert.equal(patch.status, 200);
    assert.equal((await h.cognito.list()).find((u) => u.id === STAFF.sub).role, 'level0');
    const del = await h.call('DELETE /api/users/{id}', { user: MANAGER, params: { id: STAFF.sub } });
    assert.equal(del.status, 200);
    assert.equal((await h.cognito.list()).length, 1);
  });

  it("can't modify or remove your own account", async () => {
    const h = makeHarness();
    const demote = await h.call('PATCH /api/users/{id}', { user: MANAGER, params: { id: MANAGER.sub }, body: { role: 'level1' } });
    assert.equal(demote.status, 400);
    const del = await h.call('DELETE /api/users/{id}', { user: MANAGER, params: { id: MANAGER.sub } });
    assert.equal(del.status, 400);
  });

  it('unknown user is a 404', async () => {
    const h = makeHarness();
    const res = await h.call('DELETE /api/users/{id}', { user: MANAGER, params: { id: 'ghost' } });
    assert.equal(res.status, 404);
  });
});

describe('bug report', () => {
  const reporter = () => {
    const issues = [];
    return { issues, async createIssue(i) { issues.push(i); return { number: 42 }; } };
  };

  it('files an issue with role/device info but no name or email', async () => {
    const rep = reporter();
    const h = makeHarness({ reporter: rep });
    const res = await h.call('POST /api/bug-report', {
      user: STAFF,
      body: { message: 'The Add Party button does nothing\nafter I pick tables', screen: 'home', appVersion: '0.1.0', userAgent: 'iPhone' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.issue, 42);
    const text = JSON.stringify(rep.issues[0]);
    assert.ok(text.includes('Role: Staff'));
    assert.ok(!text.includes(STAFF.email) && !text.includes(STAFF.name));
  });

  it('refuses card numbers and too-short reports, and says so when not configured', async () => {
    const h = makeHarness({ reporter: reporter() });
    assert.equal((await h.call('POST /api/bug-report', { user: STAFF, body: { message: 'hi' } })).status, 400);
    assert.equal((await h.call('POST /api/bug-report', { user: STAFF, body: { message: 'card 4111 1111 1111 1111 failed' } })).status, 400);
    const none = makeHarness({ reporter: null });
    assert.equal((await none.call('POST /api/bug-report', { user: STAFF, body: { message: 'something broke' } })).status, 503);
  });
});
