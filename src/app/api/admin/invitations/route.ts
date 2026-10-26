import { proxyAdminInvitations } from '@/server/admin-invitations';
import { respond } from '@/server/http';

export const runtime = 'nodejs';
export async function GET(request: Request) { return respond(() => proxyAdminInvitations(request)); }
export async function POST(request: Request) { return respond(() => proxyAdminInvitations(request)); }
