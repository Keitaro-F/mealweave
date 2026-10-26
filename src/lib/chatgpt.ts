export const CHATGPT_PLUGINS_URL = 'https://chatgpt.com/plugins';
// Public OAuth client registered for this deployment. This is not a password or API key.
export const FUELMETRY_PUBLIC_OAUTH_CLIENT_ID = '282a5d58-dcf4-45bf-a47b-1ceb85cdb95f';
export const CHATGPT_CONNECTION_TEST_PROMPT = 'Fuelmetryで今日の食事記録を確認してください。読み取りだけ行い、登録・変更はしないでください。';

// Opens a filled composer. Users can explicitly select @Fuelmetry if needed.
export function chatgptEntryUrl(date?: string) {
  const prompt = date
    ? `Fuelmetryを使って、${date}（日本時間）の食事を記録してください。食事内容：`
    : 'Fuelmetryを使って食事を記録してください。食事内容：';
  return `https://chatgpt.com/?prompt=${encodeURIComponent(prompt)}`;
}
export const MEALWEAVE_CHATGPT_URL = chatgptEntryUrl();
