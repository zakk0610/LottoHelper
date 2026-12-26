# LottoHelper — 彩券行刮刮樂掃條碼點帳系統

專為台灣彩券行設計的刮刮樂掃條碼收銀、庫存管理與交班對帳工具。

## 📱 線上實測連結

### Phase 1 MVP（本機零設定 Demo 版：進貨庫存＋收銀作廢＋三合一交班）
- **一般瀏覽器（Android Chrome / iPhone Safari）直接開啟**：
  https://zakk0610.github.io/LottoHelper/demo/
- **透過 LINE 傳送或點開請用此連結**（自動跳轉外部瀏覽器，避免 LINE 內建瀏覽器擋相機權限）：
  https://zakk0610.github.io/LottoHelper/demo/?openExternalBrowser=1

### Phase 0（早期純掃碼手感原型）
- **一般瀏覽器直接開啟**：
  https://zakk0610.github.io/LottoHelper/poc/
- **LINE 連結**：
  https://zakk0610.github.io/LottoHelper/poc/?openExternalBrowser=1

> 提示：跳轉至 Chrome／Safari 開啟後，點擊選單「**加入主畫面**」即可像 App 一樣使用。

---

## 專案檔案結構

- `poc/` — **Phase 0 手機掃條碼驗證原型（Android PWA）**
  - `poc/index.html`：支援 Android Chrome 原生 Google ML Kit (`BarcodeDetector`) 掃條碼（含 iPhone Safari ZXing 備援與手動輸入）
  - `poc/manifest.json`：PWA 主畫面安裝設定
  - `poc/serve_https.py`：本機 Wi-Fi HTTPS 測試伺服器
- `BARCODE_SPEC.md` — 現行刮刮樂條碼實解規格（ITF 16 碼／Luhn 校驗／正面 Data Matrix／尺寸與掃描座選型筆記）
- `PROPOSAL.md` — 完整專案企劃提案書
- `COMPETITOR_ANALYSIS.md` — 台灣彩券行管理系統競爭對手分析報告

---

## 本機同 Wi-Fi 測試方式

若希望不透過公開網頁、直接於區域網路測試：

```bash
python3 poc/serve_https.py
```

啟動後以 Android Chrome 開啟終端機顯示的 `https://<電腦IP>:8443` 即可。

## 未來轉回 Private Repo 時的免費部署方式

若後續將倉庫改回 Private（GitHub 免費帳號的 Private Repo 不支援 GitHub Pages），可免費串接 [Cloudflare Pages](https://pages.cloudflare.com/) 或 [Vercel](https://vercel.com/)：

1. 使用 GitHub 帳號登入並匯入 `LottoHelper` 倉庫。
2. 將發佈根目錄（Root Directory / Output Directory）設為 `poc`（無須 Build Command）。
3. 部署完成後即可取得專屬正式 `https://` 測試網址。
