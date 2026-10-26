import { AdminInvitations } from '@/client/admin-invitations';
import { AuthGate } from '@/client/auth-gate';
import './admin.css';

export const dynamic = 'force-dynamic';

export default function AdminInvitationsPage() {
  return <AuthGate local={false}><AdminInvitations /></AuthGate>;
}
