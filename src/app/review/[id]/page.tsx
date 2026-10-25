import { AuthGate } from '@/client/auth-gate';
import { DraftReview } from '@/client/draft-review';
export const dynamic = 'force-dynamic';
export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const local = process.env.NUTRILOG_LOCAL_MODE === 'true' && process.env.NODE_ENV !== 'production';
  return <AuthGate local={local}><DraftReview id={id} /></AuthGate>;
}
