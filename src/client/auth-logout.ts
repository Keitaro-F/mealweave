import type { SupabaseClient } from '@supabase/supabase-js';
import { disconnectPushDevice } from './push-device';

export async function logoutCurrentBrowser(auth: Pick<SupabaseClient['auth'], 'signOut'>) {
  await disconnectPushDevice();
  // A normal browser logout must preserve ChatGPT OAuth and other device sessions.
  return auth.signOut({ scope: 'local' });
}
