export interface ParsedBackItf16 {
  kind: 'back_itf16';
  canonicalId: string;
  formatted: string;
  gameCode: string;
  edition: string;
  bookNo: string;
  ticketNo: string;
  reserved: string;
  checkDigit: string;
}

export interface ParsedFrontDataMatrix {
  kind: 'front_datamatrix';
  raw: string;
  digits: string;
  bookNo: string;
  ticketNo: string;
}

export interface ParsedInvalidChecksum {
  kind: 'invalid_checksum';
  raw: string;
  digits: string;
}

export interface ParsedUnsupported {
  kind: 'unsupported';
  raw: string;
  digits: string;
}

export type ParsedBarcode =
  | ParsedBackItf16
  | ParsedFrontDataMatrix
  | ParsedInvalidChecksum
  | ParsedUnsupported;

/**
 * 標準 Luhn 演算法校驗（台彩刮刮樂背面 16 碼 ITF 末碼檢查碼）
 */
export function isValidLuhn(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/**
 * 依據前 15 碼計算標準 Luhn 末碼（供整本賣組出合法 16 碼條碼）
 */
export function computeLuhnCheckDigit(payload15: string): string {
  if (!/^\d{15}$/.test(payload15)) {
    throw new Error(`Luhn payload 必須為 15 碼純數字，收到：${payload15}`);
  }
  let sum = 0;
  // 加上檢查碼後末位為索引 15（不加倍），因此 payload15 最右邊索引 14 會加倍
  let shouldDouble = true;
  for (let i = payload15.length - 1; i >= 0; i--) {
    let d = payload15.charCodeAt(i) - 48;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  const check = (10 - (sum % 10)) % 10;
  return String(check);
}

export function formatBackBarcode(digits16: string): string {
  return `${digits16.slice(0, 4)}-${digits16.slice(4, 5)}-${digits16.slice(5, 11)}-${digits16.slice(11, 14)}-${digits16.slice(14, 15)}-${digits16.slice(15, 16)}`;
}

export function buildTaiwanScratchBarcode(params: {
  gameCode: string;
  edition: string;
  bookNo: string;
  ticketNo: string;
  reserved?: string;
}): { canonicalId: string; formatted: string; checkDigit: string } {
  const gameCode = params.gameCode.padStart(4, '0');
  const edition = (params.edition || '1').slice(0, 1);
  const bookNo = params.bookNo.padStart(6, '0');
  const ticketNo = params.ticketNo.padStart(3, '0');
  const reserved = (params.reserved || '0').slice(0, 1);
  const payload15 = `${gameCode}${edition}${bookNo}${ticketNo}${reserved}`;
  const checkDigit = computeLuhnCheckDigit(payload15);
  const canonicalId = `${payload15}${checkDigit}`;
  return {
    canonicalId,
    formatted: formatBackBarcode(canonicalId),
    checkDigit,
  };
}

/**
 * 解析台灣彩券刮刮樂條碼：
 * - 正面右上 10 碼 Data Matrix（0 + 6 碼本號 + 3 碼張號）→ 攔截並提示翻面
 * - 背面 16 碼 ITF（遊戲編號4 + 版次1 + 本號6 + 張號3 + 保留1 + Luhn1）→ 驗證通過回傳結構
 * - 其餘短讀或非台彩條碼 → 攔截忽略
 */
export function parseTaiwanScratchBarcode(rawValue: string, format = ''): ParsedBarcode {
  const raw = String(rawValue || '').trim();
  const digits = raw.replace(/[\s-]/g, '');
  const fmtLower = String(format || '').toLowerCase();

  // 1. 正面 10 碼 Data Matrix 攔截
  if (
    fmtLower.includes('data_matrix') ||
    fmtLower.includes('datamatrix') ||
    /^0\d{9}$/.test(digits)
  ) {
    const bookNo = digits.length === 10 ? digits.slice(1, 7) : '';
    const ticketNo = digits.length === 10 ? digits.slice(7, 10) : '';
    return { kind: 'front_datamatrix', raw, digits, bookNo, ticketNo };
  }

  // 2. 背面 16 碼 ITF ＋ Luhn 校驗
  if (/^\d{16}$/.test(digits)) {
    if (!isValidLuhn(digits)) {
      return { kind: 'invalid_checksum', raw, digits };
    }
    const gameCode = digits.slice(0, 4);
    const edition = digits.slice(4, 5);
    const bookNo = digits.slice(5, 11);
    const ticketNo = digits.slice(11, 14);
    const reserved = digits.slice(14, 15);
    const checkDigit = digits.slice(15, 16);
    return {
      kind: 'back_itf16',
      canonicalId: digits,
      formatted: formatBackBarcode(digits),
      gameCode,
      edition,
      bookNo,
      ticketNo,
      reserved,
      checkDigit,
    };
  }

  // 3. 失焦短讀或其他無關條碼
  return { kind: 'unsupported', raw, digits };
}
