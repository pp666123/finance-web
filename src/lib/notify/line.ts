/**
 * LINE Messaging API 推播（.env.local）：
 *   LINE_CHANNEL_ACCESS_TOKEN=Messaging API 頻道的 Channel access token（long-lived）
 *   LINE_USER_ID=LINE Developers 後台 Basic settings 的「Your user ID」（U 開頭）
 */
export async function sendLine(text: string) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const to = process.env.LINE_USER_ID;
  if (!token || !to) throw new Error("尚未設定 LINE_CHANNEL_ACCESS_TOKEN 或 LINE_USER_ID（.env.local）");
  const res = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ to, messages: [{ type: "text", text: text.slice(0, 4900) }] }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const hint =
      res.status === 401
        ? "（Channel access token 錯誤或已失效）"
        : res.status === 400 && /to/i.test(body)
          ? "（LINE_USER_ID 錯誤，或還沒把這個官方帳號加為好友）"
          : res.status === 429
            ? "（超過本月免費訊息額度或請求太頻繁）"
            : "";
    throw new Error(`LINE 回應 ${res.status}${hint}：${body.slice(0, 200)}`);
  }
}
