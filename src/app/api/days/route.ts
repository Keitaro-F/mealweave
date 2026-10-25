import { getRequestContext } from '@/server/context';
import { readJson, respond } from '@/server/http';
import { HttpError } from '@/server/store';
import { validDate } from '@/server/validation';
export const runtime = 'nodejs';
export async function PUT(request: Request) { return respond(async () => {
 const { store } = await getRequestContext(request); const body = await readJson(request);
 if (body.status !== null && body.status !== 'complete' && body.status !== 'skipped') throw new HttpError(400, '日付の状態が正しくありません。');
 await store.setDay(validDate(body.date), body.status); return { ok: true };
}); }
