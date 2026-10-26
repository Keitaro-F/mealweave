import { getRequestContext } from '@/server/context';
import { readJson, respond } from '@/server/http';
import { LOCAL_NOTIFICATION_SETTINGS, notificationInput, notificationRpcError } from '@/server/notifications';
import { HttpError } from '@/server/store';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  return respond(async () => {
    const { client } = await getRequestContext(request);
    if (!client) return LOCAL_NOTIFICATION_SETTINGS;
    const { data, error } = await client.rpc('fuelmetry_notification_settings');
    if (error) notificationRpcError(error);
    return data;
  });
}

export async function POST(request: Request) {
  return respond(async () => {
    const { client } = await getRequestContext(request);
    if (!client) throw new HttpError(503, '通知はクラウド版のFuelmetryで設定してください。');
    const input = notificationInput(await readJson(request));
    const { data, error } = await client.rpc('fuelmetry_update_notifications', input);
    if (error) notificationRpcError(error);
    return data;
  });
}
