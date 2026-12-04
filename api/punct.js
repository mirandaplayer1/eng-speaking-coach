// Vercel serverless function：幫「沒有標點的自動字幕」補上標點和大小寫。不改字、不換順序，前端才能把時間點對回去。
// POST /api/punct  { text }  ->  { text }
import { gemini, cors, body } from "./_gemini.js";

export default async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  const text = String(body(req).text || "").replace(/\s+/g, " ").trim();
  if (!text) return res.status(400).json({ error: "沒有內容。" });
  if (text.length > 6000) return res.status(400).json({ error: "一次太長了。" });
  const prompt =
    `Add punctuation and capitalisation to this auto-generated English transcript excerpt.\n` +
    `- Keep every word exactly as it is and in the same order. Do not add, remove, merge, split or correct any word.\n` +
    `- Keep markers such as ">>" exactly where they are.\n` +
    `- It is an excerpt: it may start and end in the middle of a sentence. Only capitalise the first word or end with a full stop if a sentence really starts or ends there.\n` +
    `- Return only the transcript text, on one line.\n\n` + text;
  const g = await gemini(prompt, { maxOutputTokens: 4096 });
  if (!g.ok) return res.status(g.status).json({ error: g.error, setup: g.setup });
  return res.status(200).json({ text: g.text.replace(/\s+/g, " ").trim() });
}
