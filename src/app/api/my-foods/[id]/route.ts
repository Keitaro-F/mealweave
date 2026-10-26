import { getRequestContext } from '@/server/context';
import { readJson, respond } from '@/server/http';
import { myFoodInput, validId, validRequestId, validRevision } from '@/server/validation';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  return respond(async () => {
    const { store } = await getRequestContext(request);
    const body = await readJson(request);
    const id = validId((await context.params).id);
    return store.saveMyFood(myFoodInput(body.food), validRequestId(body.requestId), id, validRevision(body.revision));
  });
}

export async function DELETE(request: Request, context: Context) {
  return respond(async () => {
    const { store } = await getRequestContext(request);
    const body = await readJson(request);
    const id = validId((await context.params).id);
    await store.deleteMyFood(id, validRevision(body.revision));
    return { ok: true };
  });
}
