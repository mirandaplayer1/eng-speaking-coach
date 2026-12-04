// 共用：呼叫 Gemini 產生文字或 JSON。檔名底線開頭，Vercel 不會把它當成網址。
// 只用這個 Vercel 專案自己的環境變數 GEMINI_API_KEY（可選 GEMINI_MODEL）。
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";

export function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
}
// POST 的內容：Vercel 會先解析好；保險起見字串也接受
export function body(req) {
  if (req.body && typeof req.body === "object") return req.body;
  try { return JSON.parse(req.body || "{}"); } catch (_) { return {}; }
}
// 回傳 { ok, status, error, text, data }。schema 有給就回 JSON（data），沒給就回純文字（text）。
export async function gemini(prompt, { schema, maxOutputTokens = 2048 } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { ok: false, status: 500, setup: true, error: "Vercel 還沒設定 GEMINI_API_KEY。" };
  let r, out;
  try {
    r = await fetch(`${GEMINI}/models/${process.env.GEMINI_MODEL || "gemini-3.8-flash"}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens, ...(schema ? { responseMimeType: "application/json", responseSchema: schema } : {}) },
      }),
    });
    out = await r.json().catch(() => ({}));
  } catch (_) { return { ok: false, status: 502, error: "連不到 Gemini，請再試一次。" }; }
  if (!r.ok) return { ok: false, status: r.status === 429 ? 429 : 502, error: r.status === 429 ? "今天的 Gemini 免費額度用完了。" : out?.error?.message || "Gemini 失敗（" + r.status + "）" };
  const text = (out.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!schema) return { ok: true, text };
  try { return { ok: true, data: JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "")) }; }
  catch (_) { return { ok: false, status: 502, error: "Gemini 回傳的格式錯誤，請重試。" }; }
}
