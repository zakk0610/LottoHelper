import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

// 若在 LINE 內建瀏覽器開啟，自動附加參數跳轉至系統預設瀏覽器以取得相機權限
if (typeof navigator !== 'undefined' && /Line\//i.test(navigator.userAgent)) {
  const url = new URL(window.location.href);
  if (url.searchParams.get('openExternalBrowser') !== '1') {
    url.searchParams.set('openExternalBrowser', '1');
    window.location.replace(url.toString());
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
