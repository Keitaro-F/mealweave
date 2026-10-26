// ChatGPT's official training pages use the prompt parameter to open a filled composer.
// This opens the chat directly; the connected tool is selected from the user's request.
export const MEALWEAVE_PLUGIN_URL = 'https://chatgpt.com/plugins/plugin_asdk_app_6ade918ccaa48191a2259f9c5e2e1aba';
export function chatgptEntryUrl(date?: string) {
  const prompt = date
    ? `Fuelmetryを使って、${date}（日本時間）の食事を記録してください。食事内容：`
    : 'Fuelmetryを使って食事を記録してください。食事内容：';
  return `https://chatgpt.com/?prompt=${encodeURIComponent(prompt)}`;
}
export const MEALWEAVE_CHATGPT_URL = chatgptEntryUrl();
