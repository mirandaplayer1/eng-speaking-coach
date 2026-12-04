# ShadowLearn 口音教練

iPhone Safari 可用的英文發音練習工具。用 Azure Speech Pronunciation Assessment 做音素級評分，針對台灣人常見口音難點（TH、R/L、字尾子音、長短母音、V/W、重音語調）給中文練法與 YouTube 教學影片。

- `azure.js`：錄音與評分模組（自己擷取麥克風，同時送 Azure 並存成 WAV），不依賴 UI
- 錄音存在瀏覽器 IndexedDB，每句保留最近 10 次（不會同步到帳號）
- `data.js`：題庫、音素練法、影片搜尋詞
- `app.js` / `style.css`：介面
- `vendor/speech-sdk.min.js`：Microsoft Cognitive Services Speech SDK 1.40.0（MIT，見 `vendor/SPEECH-SDK-LICENSE`）

Azure 金鑰在「設定」頁輸入，存在瀏覽器 localStorage，登入後跟著帳號同步（資料庫規則只讓本人讀），不會進到 repo。

## 帳號同步（`sync.js`）
- 一打開 App 先登入（Email 加密碼），登入並同步完才進 App。帳號和密碼在 Supabase 後台開，App 裡不能自己註冊。
- 會同步：我的影片、字幕（含改過的字和翻譯）、分數和練習紀錄、每日課程進度、設定、Azure 金鑰。
- 不同步：錄音、單字卡快取。
- 做法：App 照舊讀寫 localStorage，`sync.js` 把變動的 key 傳到 Supabase 的 `shadowlearn_kv`（一個 key 一列，新的蓋舊的）。
- 資料庫：Supabase 專案 `reader`（跟另一個 App 共用），只用 `shadowlearn_` 開頭的表。
- 誰能用：`shadowlearn_allowed_emails` 這張表裡的信箱。要加人：在 Supabase 的 SQL Editor 跑 `insert into shadowlearn_allowed_emails (email) values ('小寫信箱');`，再到 Authentication → Users 幫他建帳號（這個專案關掉了自行註冊）。

## 影片跟讀（shadowing）
- `shadow.js`：YouTube 播放器 + 逐句字幕。點句重播、上一句／下一句、每句停、循環、速度 1／0.75／0.5、跟讀後用那一句評分。
- 字幕來源，照順序試：`api/captions.js`（影片原本的字幕，Supadata）→ `api/subs.js`（Gemini 聽影片產生，一次 5 分鐘）→ 手動貼逐字稿／SRT／VTT。
- 切句（`shadow.js` 的 `buildLines`）：一行一句、一個角色。`>>`、`- `、`JOHN:` 會變成角色標籤，不會拿去評分。`[Music]`、`(laughs)`、♪ 歌詞會被拿掉。超過 16 個字才在逗號或連接詞切開。
- 沒標點的自動字幕：`api/punct.js` 請 Gemini 補標點和大小寫（不改字，時間才對得回去）。
- 點現在這句裡的單字：中文意思（`api/word.js`，Gemini 看整句上下文）、音標（dictionaryapi.dev）、真人發音（維基共享資源的錄音，沒有就用手機語音）。
- 整句中文翻譯：`api/tr.js`（Gemini，一次 40 句），開關在影片下方的「中文」。
- 字幕有錯：點那一句按「改字」。想整份重來：最下面「重新抓字幕」。

Vercel 環境變數：
- `SUPADATA_API_KEY`：抓影片原本的字幕
- `GEMINI_API_KEY`：產生字幕、補標點、查單字、翻譯（可選 `GEMINI_MODEL`）

沒設 `GEMINI_API_KEY`（或在 GitHub Pages 上）也能用：單字和整句的中文改用免費的 MyMemory 翻譯（只翻現在這一句），標點改用本機的猜測規則。
