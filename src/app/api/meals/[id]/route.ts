import { getRequestContext } from '@/server/context';
import { readJson, respond } from '@/server/http';
import { mealInput, validRequestId, validRevision } from '@/server/validation';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
export async function PATCH(request: Request, context: Context) { return respond(async () => {
 const { store } = await getRequestContext(request); const body = await readJson(request); const { id } = await context.params;
 return store.updateMeal(id, mealInput(body.meal), validRevision(body.revision), validRequestId(body.requestId));
}); }
export async function DELETE(request: Request, context: Context) { return respond(async () => {
 const { store } = await getRequestContext(request); const body = await readJson(request); const { id } = await context.params;
 await store.deleteMeal(id, validRevision(body.revision)); return { ok: true };
}); }
