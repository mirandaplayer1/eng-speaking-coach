// Vercel serverless function：查一個單字「在這一句裡」的中文意思、音標、詞性。
// GET /api/word?w=單字&ctx=整句  ->  { word, zh, ipa, pos, base }
import { gemini, cors } from "./_gemini.js";

const SCHEMA = {
  type: "OBJECT",
  properties: { zh: { type: "STRING" }, ipa: { type: "STRING" }, pos: { type: "STRING" }, base: { type: "STRING" } },
  required: ["zh", "ipa", "pos", "base"],
};

export default async function handler(req, res) {
  cors(res);
  const word = String(req.query.w || "").trim().slice(0, 40);
  const ctx = String(req.query.ctx || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!/[A-Za-z]/.test(word)) return res.status(400).json({ error: "這不是英文單字。" });
  const prompt =
    `An English learner in Taiwan tapped the word "${word}" in this sentence:\n"${ctx || word}"\n\n` +
    `- "zh": what the word means IN THIS SENTENCE, in Traditional Chinese (Taiwan usage), at most 12 characters. If it is part of a phrasal verb or idiom here, give the meaning of that phrase and name the phrase.\n` +
    `- "ipa": American English IPA of the word, wrapped in slashes.\n` +
    `- "pos": part of speech in Traditional Chinese (名詞, 動詞, 形容詞, 副詞, 介系詞, 連接詞, 代名詞, 助動詞, 感嘆詞, 片語).\n` +
    `- "base": the dictionary form of the word (e.g. "running" -> "run").`;
  const g = await gemini(prompt, { schema: SCHEMA, maxOutputTokens: 256 });
  if (!g.ok) return res.status(g.status).json({ error: g.error, setup: g.setup });
  const d = g.data || {};
  res.setHeader("Cache-Control", "s-maxage=2592000");
  return res.status(200).json({ word, zh: String(d.zh || ""), ipa: String(d.ipa || ""), pos: String(d.pos || ""), base: String(d.base || "") });
}
