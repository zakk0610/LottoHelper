export interface CheckoutCalculationInput {
  scratchSales: number;
  helperTerminalSales: number;
  helperTerminalPrize: number;
  cashReceived?: number | null;
}

export interface CheckoutCalculationResult {
  scratchSales: number;
  helperTerminalSales: number;
  helperTerminalPrize: number;
  /** 正數＝應收客人金額；負數＝應找現金給客人；0＝剛好抵銷 */
  helperNetCollect: number;
  /** 當 helperNetCollect < 0 時，應退／找現金給客人的正數金額 */
  payoutToCustomer: number;
  /** 客人交付現金後的找零金額（僅在應收 > 0 且輸入實收金額時計算） */
  changeDue: number | null;
  /** 實收金額不足應收時的差額 */
  shortfall: number;
}

/**
 * 三種彩券合買＋已刷機台兌獎折抵之單筆找零試算。
 * 注意：helperTerminalSales 與 helperTerminalPrize 僅作當筆合併找零，不重複計入全店交班對帳總額。
 */
export function calcCheckoutSummary(
  input: CheckoutCalculationInput,
): CheckoutCalculationResult {
  const scratchSales = Math.max(0, Math.round(input.scratchSales || 0));
  const helperTerminalSales = Math.max(0, Math.round(input.helperTerminalSales || 0));
  const helperTerminalPrize = Math.max(0, Math.round(input.helperTerminalPrize || 0));

  const helperNetCollect = scratchSales + helperTerminalSales - helperTerminalPrize;
  const payoutToCustomer = helperNetCollect < 0 ? Math.abs(helperNetCollect) : 0;

  let changeDue: number | null = null;
  let shortfall = 0;

  if (helperNetCollect > 0 && input.cashReceived != null && !Number.isNaN(input.cashReceived)) {
    const received = Math.round(input.cashReceived);
    if (received >= helperNetCollect) {
      changeDue = received - helperNetCollect;
    } else {
      shortfall = helperNetCollect - received;
    }
  }

  return {
    scratchSales,
    helperTerminalSales,
    helperTerminalPrize,
    helperNetCollect,
    payoutToCustomer,
    changeDue,
    shortfall,
  };
}
