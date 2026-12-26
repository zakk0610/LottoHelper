import { describe, expect, it } from 'vitest';
import {
  buildTaiwanScratchBarcode,
  computeLuhnCheckDigit,
  isValidLuhn,
  parseTaiwanScratchBarcode,
} from './parser';
import { buildRemainingPackTickets } from './wholePack';

describe('Taiwan Lottery Scratch-off Barcode Parser (BARCODE_SPEC.md)', () => {
  it('parses all 3 real verified 2026 tickets accurately', () => {
    const samples = [
      {
        raw: '5162102860406807',
        formatted: '5162-1-028604-068-0-7',
        gameCode: '5162',
        bookNo: '028604',
        ticketNo: '068',
        checkDigit: '7',
      },
      {
        raw: '5173-1-011703-047-0-9',
        formatted: '5173-1-011703-047-0-9',
        gameCode: '5173',
        bookNo: '011703',
        ticketNo: '047',
        checkDigit: '9',
      },
      {
        raw: '5174103650000400',
        formatted: '5174-1-036500-004-0-0',
        gameCode: '5174',
        bookNo: '036500',
        ticketNo: '004',
        checkDigit: '0',
      },
    ];

    for (const s of samples) {
      const parsed = parseTaiwanScratchBarcode(s.raw, 'itf');
      expect(parsed.kind).toBe('back_itf16');
      if (parsed.kind === 'back_itf16') {
        expect(parsed.formatted).toBe(s.formatted);
        expect(parsed.gameCode).toBe(s.gameCode);
        expect(parsed.bookNo).toBe(s.bookNo);
        expect(parsed.ticketNo).toBe(s.ticketNo);
        expect(parsed.checkDigit).toBe(s.checkDigit);
      }
      // Verify Luhn check digit generator reproduces real check digits
      const payload15 = s.raw.replace(/-/g, '').slice(0, 15);
      expect(computeLuhnCheckDigit(payload15)).toBe(s.checkDigit);
    }
  });

  it('blocks front 10-digit Data Matrix codes and instructs flip', () => {
    const byFormat = parseTaiwanScratchBarcode('0036500004', 'data_matrix');
    expect(byFormat.kind).toBe('front_datamatrix');
    if (byFormat.kind === 'front_datamatrix') {
      expect(byFormat.bookNo).toBe('036500');
      expect(byFormat.ticketNo).toBe('004');
    }

    const byDigitsOnly = parseTaiwanScratchBarcode('0011703047', '');
    expect(byDigitsOnly.kind).toBe('front_datamatrix');
  });

  it('rejects tampered check digit or short-read ITF barcodes', () => {
    const badCheck = parseTaiwanScratchBarcode('5174103650000405', 'itf');
    expect(badCheck.kind).toBe('invalid_checksum');

    const shortRead = parseTaiwanScratchBarcode('517410365000', 'itf');
    expect(shortRead.kind).toBe('unsupported');

    expect(isValidLuhn('5174103650000400')).toBe(true);
    expect(isValidLuhn('5174103650000401')).toBe(false);
  });

  it('builds valid Luhn-verified 16-digit barcodes', () => {
    const built = buildTaiwanScratchBarcode({
      gameCode: '5174',
      edition: '1',
      bookNo: '036500',
      ticketNo: '004',
      reserved: '0',
    });
    expect(built.canonicalId).toBe('5174103650000400');
    expect(built.formatted).toBe('5174-1-036500-004-0-0');
  });
});

describe('Whole Pack Remaining Ticket Generator', () => {
  it('excludes previously sold tickets and generates valid Luhn barcodes', () => {
    const remaining = buildRemainingPackTickets({
      gameCode: '5174',
      edition: '1',
      bookNo: '036500',
      reservedDigit: '0',
      totalTickets: 100,
      ticketNoStart: 1,
      soldTicketNos: ['004', '015', '099', '100'],
    });

    expect(remaining).toHaveLength(96);
    expect(remaining.some((t) => t.ticketNo === '004')).toBe(false);
    expect(remaining.some((t) => t.ticketNo === '001')).toBe(true);
    expect(remaining.some((t) => t.ticketNo === '098')).toBe(true);

    // Every generated barcode must pass parser & Luhn check
    for (const t of remaining) {
      const parsed = parseTaiwanScratchBarcode(t.barcodeRaw, 'itf');
      expect(parsed.kind).toBe('back_itf16');
    }
  });

  it('handles $2,000 16-ticket pack and auto-detects 000 start if observed', () => {
    const remaining = buildRemainingPackTickets({
      gameCode: '5200',
      edition: '1',
      bookNo: '000001',
      reservedDigit: '0',
      totalTickets: 16,
      ticketNoStart: 1,
      soldTicketNos: ['000', '002'],
    });
    expect(remaining).toHaveLength(14);
    expect(remaining[0].ticketNo).toBe('001');
    expect(remaining[remaining.length - 1].ticketNo).toBe('015');
  });
});
