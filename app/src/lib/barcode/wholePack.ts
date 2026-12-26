import { buildTaiwanScratchBarcode } from './parser';

export interface RemainingPackTicket {
  barcodeRaw: string;
  barcodeFormatted: string;
  ticketNo: string;
}

/**
 * 計算整本賣時「該本尚未售出」的剩餘票券與合法 16 碼條碼。
 * 若已售張號或本次掃描張號包含 '000'，會自動將起始號視為 0；否則採用設定之 ticketNoStart。
 */
export function buildRemainingPackTickets(params: {
  gameCode: string;
  edition: string;
  bookNo: string;
  reservedDigit: string;
  totalTickets: number;
  ticketNoStart: 0 | 1;
  soldTicketNos: Iterable<string>;
  observedTicketNo?: string;
}): RemainingPackTicket[] {
  const soldSet = new Set<string>();
  for (const t of params.soldTicketNos) {
    soldSet.add(t.padStart(3, '0'));
  }

  const effectiveStart: 0 | 1 =
    soldSet.has('000') || params.observedTicketNo === '000' ? 0 : params.ticketNoStart;

  const remaining: RemainingPackTicket[] = [];
  for (let i = 0; i < params.totalTickets; i++) {
    const num = effectiveStart + i;
    const ticketNo = String(num).padStart(3, '0');
    if (soldSet.has(ticketNo)) continue;
    const built = buildTaiwanScratchBarcode({
      gameCode: params.gameCode,
      edition: params.edition,
      bookNo: params.bookNo,
      ticketNo,
      reserved: params.reservedDigit,
    });
    remaining.push({
      barcodeRaw: built.canonicalId,
      barcodeFormatted: built.formatted,
      ticketNo,
    });
  }
  return remaining;
}
