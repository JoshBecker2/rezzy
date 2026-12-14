import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createApi } from '../../backend/src/api.mjs';
import { createMemoryStore } from '../../backend/src/lib/db.mjs';
import { createMemoryCognito } from '../../backend/src/lib/cognito.mjs';

describe('SAM template <-> API routes', () => {
  const yaml = readFileSync(new URL('../../template.yaml', import.meta.url), 'utf8');

  // Pull "Path: X, Method: Y" pairs out of the explicit HttpApi events.
  const declared = [...yaml.matchAll(/Path:\s*'?([^,'\s]+)'?,\s*Method:\s*([A-Z]+)/g)].map((m) => `${m[2]} ${m[1]}`);
  const handler = createApi({ store: createMemoryStore(), cognito: createMemoryCognito(), reporter: null });

  it('declares exactly the routes the Lambda handles (API Gateway routeKey must match)', () => {
    assert.deepEqual([...declared].sort(), [...handler.routeKeys].sort());
  });

  it('every route sits behind the default Cognito JWT authorizer (no route opts out)', () => {
    assert.match(yaml, /DefaultAuthorizer:\s*CognitoJwt/);
    assert.ok(!/Auth:\s*\n\s*Authorizer:\s*NONE/i.test(yaml));
  });

  it('keeps the bucket private and sign-up admin-only', () => {
    assert.match(yaml, /AllowAdminCreateUserOnly:\s*true/);
    assert.match(yaml, /BlockPublicPolicy:\s*true/);
  });
});
