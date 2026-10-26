import { AuthGate } from '@/client/auth-gate';
import { NotificationSettings } from '@/client/notification-settings';
import './notifications.css';

export const dynamic = 'force-dynamic';

export default function NotificationsPage() {
  const local = process.env.NUTRILOG_LOCAL_MODE === 'true' && process.env.NODE_ENV !== 'production';
  return <AuthGate local={local}><NotificationSettings /></AuthGate>;
}
