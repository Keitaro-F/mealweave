import { getRequestContext } from '@/server/context';
import { readJson, respond } from '@/server/http';
import { goalsInput } from '@/server/validation';
export const runtime = 'nodejs';
export async function PUT(request: Request) { return respond(async () => {
 const { store } = await getRequestContext(request); return store.setGoals(goalsInput(await readJson(request)));
}); }
