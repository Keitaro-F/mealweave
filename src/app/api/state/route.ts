import { getRequestContext } from '@/server/context';
import { respond } from '@/server/http';
import { validDate } from '@/server/validation';
export const runtime = 'nodejs';
export async function GET(request: Request) { return respond(async () => {
 const { store } = await getRequestContext(request);
 return store.getState(validDate(new URL(request.url).searchParams.get('date')));
}); }
