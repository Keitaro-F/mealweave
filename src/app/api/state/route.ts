import { getRequestContext } from '@/server/context';
import { respond } from '@/server/http';
import { validDate, validDateRange } from '@/server/validation';
import { HttpError } from '@/server/store';
export const runtime = 'nodejs';
export async function GET(request: Request) { return respond(async () => {
 const { store } = await getRequestContext(request);
 const query = new URL(request.url).searchParams;
 if (query.has('start') || query.has('end')) {
   if (query.has('date')) throw new HttpError(400, '日付と期間は同時に指定できません。');
   const { start, end } = validDateRange(query.get('start'), query.get('end'));
   return store.getRange(start, end);
 }
 return store.getState(validDate(query.get('date')));
}); }
