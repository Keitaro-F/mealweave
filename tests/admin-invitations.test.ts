import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_USER_ID, INVITATION_REDIRECT_URL, INVITATION_PROJECT_URL,
  createInvitationHandler, type AuthUser, type InvitationDependencies,
} from '../supabase/functions/_shared/admin-invitations';
import { adminAccess, proxyAdminInvitations } from '../src/server/admin-invitations';
import { HttpError } from '../src/server/store';

const token = (overrides: Record<string, unknown> = {}) => `test.${Buffer.from(JSON.stringify({
  sub: ADMIN_USER_ID, aud: 'authenticated', role: 'authenticated', ...overrides,
})).toString('base64url')}.test`;
function request(method = 'POST', body: unknown = { email: 'guest@example.com' }, jwt = token()) {
  return new Request('https://mealweave-keitaro.vercel.app/api/admin/invitations', {
    method, headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
}

function fixture() {
  const state = {
    user: { id: ADMIN_USER_ID } as AuthUser | null, authError: null as unknown,
    users: [] as AuthUser[], adminCreations: 0, listCalls: 0, invitations: [] as { email: string; redirectTo: string }[],
    listError: null as { status: number; code?: string } | null,
    inviteError: null as { status: number; code?: string } | null,
  };
  const dependencies: InvitationDependencies = {
    getUser: async () => ({ user: state.user, error: state.authError }),
    createAdmin: () => {
      state.adminCreations++;
      return {
        listUsers: async (page, perPage) => {
          state.listCalls++;
          return { users: state.users.slice((page - 1) * perPage, page * perPage), error: state.listError };
        },
        invite: async (email, redirectTo) => {
          state.invitations.push({ email, redirectTo });
          return { error: state.inviteError };
        },
      };
    },
  };
  return { state, dependencies, handler: createInvitationHandler(dependencies) };
}

test('Edge authorization denies unauthenticated, non-owner, OAuth and anonymous callers before privileged client creation', async (t) => {
  const cases = [
    { name: 'missing bearer', req: new Request('https://example.com', { method: 'POST' }), status: 401 },
    { name: 'getUser rejects', authError: new Error('invalid'), status: 401 },
    { name: 'non-owner', user: { id: 'other-user' }, status: 403 },
    { name: 'forged subject', claims: { sub: 'another-user' }, status: 403 },
    { name: 'OAuth', claims: { client_id: 'mcp-client' }, status: 403 },
    { name: 'null OAuth claim', claims: { client_id: null }, status: 403 },
    { name: 'wrong audience', claims: { aud: ['authenticated', 'other'] }, status: 403 },
    { name: 'service role', claims: { role: 'service_role' }, status: 403 },
    { name: 'anonymous JWT', claims: { is_anonymous: true }, status: 403 },
    { name: 'anonymous user', user: { id: ADMIN_USER_ID, is_anonymous: true }, status: 403 },
  ];
  for (const item of cases) await t.test(item.name, async () => {
    const { handler, state } = fixture();
    if (item.user) state.user = item.user;
    if (item.authError) state.authError = item.authError;
    const response = await handler(item.req ?? request('POST', undefined, token(item.claims)));
    assert.equal(response.status, item.status);
    assert.equal(state.adminCreations, 0);
    assert.equal(state.listCalls, 0);
    assert.equal(state.invitations.length, 0);
  });
});

test('Edge sends a normalized email once with the fixed redirect and no caller metadata', async () => {
  const { handler, state } = fixture();
  const response = await handler(request('POST', { email: ' Guest@Example.COM ' }, token({ aud: ['authenticated'] })));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).email, 'guest@example.com');
  assert.deepEqual(state.invitations, [{ email: 'guest@example.com', redirectTo: INVITATION_REDIRECT_URL }]);
});

test('Edge rejects malformed, oversized and unknown fields without invoking invite', async (t) => {
  for (const body of [null, [], {}, { email: '' }, { email: 'bad' }, { email: 'a..b@example.com' },
    { email: 'guest@example.com', redirectTo: 'https://evil.example' },
    { email: 'guest@example.com', data: { role: 'admin' } }, { email: 'x'.repeat(2050) }]) {
    await t.test(JSON.stringify(body).slice(0, 60), async () => {
      const { handler, state } = fixture();
      const response = await handler(request('POST', body));
      assert.ok([400, 413].includes(response.status));
      assert.equal(state.invitations.length, 0);
      assert.equal(state.listCalls, 0);
    });
  }
});

test('Edge finds an existing unconfirmed account on later pages and never resends', async () => {
  const { handler, state } = fixture();
  state.users = Array.from({ length: 100 }, (_, i) => ({ id: String(i), email: `${i}@example.com` }));
  state.users.push({ id: 'invited', email: 'GUEST@EXAMPLE.COM', invited_at: '2026-10-26T01:00:00Z' });
  const response = await handler(request());
  assert.equal(response.status, 409);
  assert.equal(state.listCalls, 2);
  assert.equal(state.invitations.length, 0);
});

test('Edge returns only the five allowed user fields', async () => {
  const { handler, state } = fixture();
  state.users = [{ id: 'guest', email: 'guest@example.com', invited_at: '2026-10-26T01:00:00Z',
    ...{ user_metadata: { secret: 'hidden' }, app_metadata: { role: 'admin' }, phone: 'private' } }];
  const response = await handler(request('GET'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { users: [{ id: 'guest', email: 'guest@example.com',
    invitedAt: '2026-10-26T01:00:00Z', emailConfirmedAt: null, lastSignInAt: null }] });
});

test('Edge fails closed when lookup fails; handles SMTP throttling without retry', async () => {
  const first = fixture();
  first.state.listError = { status: 500 };
  assert.equal((await first.handler(request())).status, 502);
  assert.equal(first.state.invitations.length, 0);
  const second = fixture();
  second.state.inviteError = { status: 429, code: 'over_email_send_rate_limit' };
  assert.equal((await second.handler(request())).status, 429);
  assert.equal(second.state.invitations.length, 1);
});

test('Edge blocks overlapping invites for the same normalized email within an isolate', async () => {
  const { dependencies, state } = fixture();
  let finishInvite!: () => void;
  let startedInvite!: () => void;
  const started = new Promise<void>(resolve => { startedInvite = resolve; });
  const finish = new Promise<void>(resolve => { finishInvite = resolve; });
  const original = dependencies.createAdmin;
  dependencies.createAdmin = () => {
    const admin = original();
    return { ...admin, invite: async (email, redirectTo) => {
      startedInvite(); await finish; return admin.invite(email, redirectTo);
    } };
  };
  const handler = createInvitationHandler(dependencies);
  const first = handler(request());
  await started;
  assert.equal((await handler(request('POST', { email: 'GUEST@example.com' }))).status, 409);
  finishInvite();
  assert.equal((await first).status, 200);
  assert.equal(state.invitations.length, 1);
});

test('Next independently verifies owner and forwards only the user JWT, public key and normalized email', async (t) => {
  const keys = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'];
  const saved = keys.map(key => process.env[key]);
  process.env.NEXT_PUBLIC_SUPABASE_URL = INVITATION_PROJECT_URL;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  let userId = ADMIN_USER_ID;
  let forwarded = 0;
  let failure = false;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const outgoing = new Request(input, init);
    if (outgoing.url.endsWith('/auth/v1/user')) return Response.json({ id: userId });
    assert.equal(outgoing.url, `${INVITATION_PROJECT_URL}/functions/v1/fuelmetry-admin-invitations`);
    assert.equal(outgoing.headers.get('authorization'), `Bearer ${token()}`);
    assert.equal(outgoing.headers.get('apikey'), 'sb_publishable_test');
    assert.deepEqual(await outgoing.json(), { email: 'guest@example.com' });
    assert.ok(init?.signal);
    assert.equal(init?.redirect, 'error');
    forwarded++;
    if (failure) throw new Error('network failure');
    return Response.json({ email: 'guest@example.com', message: 'sent' });
  });
  try {
    assert.deepEqual(await adminAccess(request('GET')), { isAdmin: true, configured: true });
    assert.deepEqual(await proxyAdminInvitations(request('POST', { email: ' Guest@Example.com ' })), { email: 'guest@example.com', message: 'sent' });
    assert.equal(forwarded, 1);
    userId = 'other-user';
    assert.deepEqual(await adminAccess(request('GET')), { isAdmin: false, configured: true });
    await assert.rejects(proxyAdminInvitations(request()), (error: unknown) => error instanceof HttpError && error.status === 403);
    assert.equal(forwarded, 1);
    userId = ADMIN_USER_ID;
    await assert.rejects(proxyAdminInvitations(request('POST', { email: 'guest@example.com', redirectTo: 'https://evil.example' })),
      (error: unknown) => error instanceof HttpError && error.status === 400);
    assert.equal(forwarded, 1);
    failure = true;
    await assert.rejects(proxyAdminInvitations(request()), (error: unknown) => error instanceof HttpError && error.status === 503);
    assert.equal(forwarded, 2, 'failed POST is never retried');
  } finally {
    fetchMock.mock.restore();
    keys.forEach((key, index) => { if (saved[index] === undefined) delete process.env[key]; else process.env[key] = saved[index]; });
  }
});
