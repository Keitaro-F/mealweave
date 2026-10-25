import NutriLogApp from '@/components/nutrilog-app';
import { AuthGate } from '@/client/auth-gate';

export const dynamic = 'force-dynamic';
export default function Home() {
  const local = process.env.NUTRILOG_LOCAL_MODE === 'true' && process.env.NODE_ENV !== 'production';
  return <AuthGate local={local}><NutriLogApp /></AuthGate>;
}
