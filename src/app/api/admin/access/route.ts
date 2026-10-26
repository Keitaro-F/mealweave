import { adminAccess } from '@/server/admin-invitations';
import { respond } from '@/server/http';

export const runtime = 'nodejs';
export async function GET(request: Request) { return respond(() => adminAccess(request)); }
