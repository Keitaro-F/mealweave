import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import webpush from 'npm:web-push@3.6.7';
import { createPushDispatchHandler, createPushSender } from '../_shared/push-reminders.ts';

const projectUrl = Deno.env.get('SUPABASE_URL') ?? '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const boundedFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
// A dedicated client never receives the incoming Authorization header.
const admin = createClient(projectUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: boundedFetch },
});

async function rpc(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error('Push database operation failed');
  return data;
}

Deno.serve(createPushDispatchHandler({
  expectedProjectUrl: projectUrl,
  getConfig: () => rpc('fuelmetry_push_config'),
  claim: (limit) => rpc('fuelmetry_claim_push_reminders', { p_limit: limit }),
  isCurrent: async (id) => await rpc('fuelmetry_push_reminder_is_current', { p_id: id }) === true,
  finish: async (id, outcome) => { await rpc('fuelmetry_finish_push_reminder', { p_id: id, p_outcome: outcome }); },
  // generateRequestDetails encrypts/signs locally. Its Node HTTP sender is never used.
  send: createPushSender((subscription, payload, options) => webpush.generateRequestDetails(subscription, payload, options)),
}));
