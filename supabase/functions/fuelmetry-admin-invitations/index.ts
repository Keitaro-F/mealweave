import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { createInvitationHandler, INVITATION_PROJECT_URL } from '../_shared/admin-invitations.ts';

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
// Every upstream request has a timeout; mutations are never retried automatically.
const boundedFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10_000) });

const handler = createInvitationHandler({
  async getUser(token) {
    const key = Deno.env.get('SUPABASE_ANON_KEY');
    if (!key || Deno.env.get('SUPABASE_URL')?.replace(/\/$/, '') !== INVITATION_PROJECT_URL) throw new Error('Invalid deployment configuration');
    const client = createClient(INVITATION_PROJECT_URL, key, { ...options, global: { fetch: boundedFetch } });
    const { data, error } = await client.auth.getUser(token);
    return { user: data.user, error };
  },
  createAdmin() {
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!key) throw new Error('Missing admin configuration');
    // A separate client prevents the caller JWT from replacing admin authorization.
    const client = createClient(INVITATION_PROJECT_URL, key, { ...options, global: { fetch: boundedFetch } });
    return {
      async listUsers(page, perPage) {
        const { data, error } = await client.auth.admin.listUsers({ page, perPage });
        return { users: data.users, error };
      },
      async invite(email, redirectTo) {
        const { error } = await client.auth.admin.inviteUserByEmail(email, { redirectTo });
        return { error };
      },
    };
  },
});

Deno.serve(handler);
