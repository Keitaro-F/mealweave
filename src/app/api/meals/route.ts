import { getRequestContext } from '@/server/context';
import { readJson, respond } from '@/server/http';
import { mealInput, validRequestId } from '@/server/validation';
export const runtime = 'nodejs';
export async function POST(request: Request) { return respond(async () => {
 const { store } = await getRequestContext(request); const body = await readJson(request);
 return store.createMeal(mealInput(body.meal), validRequestId(body.requestId));
}); }
