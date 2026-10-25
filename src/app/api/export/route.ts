import { getRequestContext } from '@/server/context';
import { respond } from '@/server/http';
export const runtime = 'nodejs';
export async function GET(request: Request) { return respond(async () => {
 const { store } = await getRequestContext(request); return store.exportData();
}); }
