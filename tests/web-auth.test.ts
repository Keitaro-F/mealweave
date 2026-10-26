import test from 'node:test';
import assert from 'node:assert/strict';
import { getRequestContext } from '../src/server/context';
import { HttpError } from '../src/server/store';

// Synthetic claims only. Auth validation is mocked at the HTTP boundary so these
// tests exercise the real getRequestContext path without contacting Supabase.
function requestWithClaims(claims: Record<string, unknown>) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return new Request('https://mealweave.example/api/drafts/test-draft', {
    headers: { Authorization: `Bearer test.${payload}.test` },
  });
}

test('Web context accepts equivalent authenticated audiences only after server validation', async (t) => {
  const settings = {
    NEXT_PUBLIC_SUPABASE_URL: 'https://web-auth-test.supabase.co',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  let authStatus = 200;
  let validationCalls = 0;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const outgoing = new Request(input, init);
    assert.equal(outgoing.url, `${settings.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user`);
    assert.equal(outgoing.method, 'GET');
    assert.ok(outgoing.headers.get('authorization')?.startsWith('Bearer test.'));
    validationCalls++;
    return Response.json(authStatus === 200
      ? { id: 'verified-user', aud: 'authenticated', role: 'authenticated' }
      : { code: 'bad_jwt', message: 'Invalid JWT' }, { status: authStatus });
  });
  try {
    for (const aud of ['authenticated', ['authenticated']]) {
      await t.test(`accepts ${JSON.stringify(aud)}`, async () => {
        const before = validationCalls;
        const context = await getRequestContext(requestWithClaims({ aud, sub: 'untrusted-subject' }));
        assert.equal(validationCalls, before + 1);
        assert.equal(context.mode, 'supabase');
        assert.equal(context.userId, 'verified-user');
      });
    }
    for (const aud of [undefined, null, 'anon', 'authenticated-other', [], ['anon'], ['authenticated', 'other'], ['authenticated', null], 1]) {
      await t.test(`rejects audience ${JSON.stringify(aud)}`, async () => {
        await assert.rejects(getRequestContext(requestWithClaims({ aud })),
          (error: unknown) => error instanceof HttpError && error.status === 403);
      });
    }
    for (const aud of ['authenticated', ['authenticated']]) {
      await t.test(`rejects OAuth client with ${JSON.stringify(aud)}`, async () => {
        await assert.rejects(getRequestContext(requestWithClaims({ aud, client_id: 'oauth-client' })),
          (error: unknown) => error instanceof HttpError && error.status === 403);
      });
    }
    authStatus = 401;
    await t.test('rejects an unverified token even with valid Web claims', async () => {
      const before = validationCalls;
      await assert.rejects(getRequestContext(requestWithClaims({ aud: ['authenticated'] })),
        (error: unknown) => error instanceof HttpError && error.status === 401);
      assert.equal(validationCalls, before + 1);
    });
  } finally {
    fetchMock.mock.restore();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
