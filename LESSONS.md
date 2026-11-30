# 每日 10 分鐘課程（lessons.json）

App 打開時讀 `lessons.json`，練習頁最上面的藍色卡片就是「今日 10 分鐘」。直接打開今天那一課的連結：`https://eng-speaking-coach.vercel.app/#today`

挑課規則：有今天日期的課就用那一課。沒有的話，用最近一堂還沒完成的過去的課。都完成了就輪流複習。完成紀錄和寫的內容只存在手機上。

## 新增一課

在 `lessons` 陣列最後加一個物件，日期不重複（YYYY-MM-DD，台灣日期），推到 `azure-coach` 分支，Vercel 會自動部署。

```json
{
  "date": "2026-12-11",
  "kind": "文法",            // 文法｜發音｜口說
  "title": "冠詞 a / the / 不加",
  "blocks": [
    { "type": "text", "md": "說明。支援 **粗體**、*斜體*、~~刪除線~~、「- 」清單、「1. 」編號清單，空一行分段。" },
    { "type": "blanks", "title": "填 a、an、the，或 ✕",
      "items": [ { "q": "We met ___ investor. ___ investor asked...", "opts": [["a","an","the","✕"],["a","an","the","✕"]], "a": ["an","the"], "why": "為什麼" } ] },
    { "type": "say", "title": "跟讀", "items": ["Sentence one.", "Sentence two."] },
    { "type": "say", "title": "最小對立", "words": true, "items": ["think", "sink"] },
    { "type": "write", "prompt": "寫兩句…", "hint": "可選：textarea 的提示範本", "speak": true, "sample": ["參考寫法一。", "參考寫法二。"] }
  ]
}
```

- `blanks`：每個 `___` 對應 `opts` 一組選項和 `a` 一個正確答案（字串要跟選項一模一樣）。
- `say`：用 Azure 逐句評分，錄音會存進歷次紀錄。
- `write`：`speak: true` 會出現「唸我寫的，逐句評分」，把她寫的英文拆成句子丟進跟讀評分。寫作本身沒有自動批改，只有參考寫法。
