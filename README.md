# LottoHelper — 彩券行刮刮樂掃碼點帳系統

專為台灣彩券行設計的刮刮樂掃碼收銀、庫存管理與交班對帳工具。

## 專案檔案結構

- `poc/` — **Phase 0 手機掃碼驗證原型（Android PWA）**
  - `poc/index.html`：支援 Android Chrome 原生 Google ML Kit (`BarcodeDetector`) 掃碼與外接 USB-C / 藍牙掃描座 (HID)
  - `poc/manifest.json`：PWA 主畫面安裝設定
  - `poc/serve_https.py`：本機 Wi-Fi HTTPS 測試伺服器
- `PROPOSAL.md` — 完整專案企劃提案書
- `COMPETITOR_ANALYSIS.md` — 台灣彩券行管理系統競爭對手分析報告

## 跨網域（4G/5G）手機實測部署（Private Repo 免費方案）

由於 GitHub 免費帳號的 Private Repo 無法開啟 GitHub Pages，建議使用免費的 **Cloudflare Pages** 或 **Vercel** 連結本私人倉庫：

1. 前往 [Cloudflare Pages](https://pages.cloudflare.com/) 或 [Vercel](https://vercel.com/) 使用 GitHub 帳號登入。
2. 選擇匯入 `LottoHelper`（Private）倉庫。
3. 將發布根目錄（Root Directory / Output Directory）設為 `poc`（無須任何 Build Command）。
4. 部署完成後，用 Android Chrome 開啟產出的 `https://` 網址即可直接開鏡頭實掃，並可「加到主畫面」當作 App 使用。
