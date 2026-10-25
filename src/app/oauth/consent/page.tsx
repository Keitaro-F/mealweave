import { AuthGate } from '@/client/auth-gate';
import { OAuthConsent } from '@/client/oauth-consent';
export const dynamic = 'force-dynamic';
export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ authorization_id?: string }> }) {
  const { authorization_id } = await searchParams;
  return <AuthGate><OAuthConsent authorizationId={authorization_id || ''} /></AuthGate>;
}
