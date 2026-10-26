import { PasswordRecovery } from '@/client/password-recovery';

export const metadata = { title: 'パスワード再設定 | Fuelmetry', robots: { index: false, follow: false } };
export default function RecoveryPage() { return <PasswordRecovery />; }
