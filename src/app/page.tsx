import NutriLogApp from '@/components/nutrilog-app';
import { AuthGate } from '@/client/auth-gate';

export const dynamic = 'force-dynamic';
export default function Home() {
  const local = process.env.NUTRILOG_LOCAL_MODE === 'true' && process.env.NODE_ENV !== 'production';
  const chatgptConfigured = !local && !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.APP_URL && process.env.MCP_OAUTH_CLIENT_IDS);
  return <AuthGate local={local}><NutriLogApp chatgptConfigured={chatgptConfigured} /></AuthGate>;
}
