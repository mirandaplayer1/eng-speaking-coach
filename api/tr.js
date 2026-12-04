// Vercel serverless function：把一批字幕句子翻成繁體中文，一句對一句。
// POST /api/tr  { lines: ["...", "..."] }  ->  { zh: ["...", "..."] }（數量一定一樣）
import { gemini, cors, body } from "./_gemini.js";

const SCHEMA = { type: "OBJECT", properties: { zh: { type: "ARRAY", items: { type: "STRING" } } }, required: ["zh"] };

export default async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  const lines = (Array.isArray(body(req).lines) ? body(req).lines : []).map((x) => String(x || "").replace(/\s+/g, " ").trim().slice(0, 400));
  if (!lines.length || lines.some((x) => !x)) return res.status(400).json({ error: "沒有內容。" });
  if (lines.length > 50) return res.status(400).json({ error: "一次最多 50 句。" });
  const prompt =
    `These are consecutive subtitle lines from one English video. Translate each line into natural Traditional Chinese (Taiwan usage) for a learner.\n` +
    `- Return exactly ${lines.length} translations in "zh", in the same order, one per line. Never merge or split lines, even when a sentence continues on the next line.\n` +
    `- Translate the meaning, keep it short, no notes.\n\n` +
    lines.map((x, i) => `${i + 1}. ${x}`).join("\n");
  const g = await gemini(prompt, { schema: SCHEMA, maxOutputTokens: 8192 });
  if (!g.ok) return res.status(g.status).json({ error: g.error, setup: g.setup });
  const zh = (Array.isArray(g.data?.zh) ? g.data.zh : []).map((x) => String(x || "").replace(/^\d+\.\s*/, "").trim());
  if (zh.length !== lines.length) return res.status(502).json({ error: "翻譯的句數對不上，請重試。" });
  return res.status(200).json({ zh });
}
