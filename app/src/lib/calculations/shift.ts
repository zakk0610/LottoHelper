import type { CashAdjustment, SaleItem } from '../../data/types';
import { round2 } from './cost';

export interface ShiftReconciliationInput {
  openingFloat: number;
  terminalLottoSales: number;
  terminalLottoPayout: number;
  terminalScratchPayout: number;
  terminalSportsSales: number;
  terminalSportsPayout: number;
  scratchSalesTotal: number;
  cashAdjNet: number;
  actualCash?: number | null;
}

export interface ShiftReconciliationResult {
  terminalSportsNet: number;
  expectedCash: number;
  actualCash: number | null;
  /** 實點現金 - 應有現金（正＝多錢、負＝少錢、0＝平帳） */
  cashDiff: number | null;
}

/**
 * 三合一共用抽屜對帳公式（防重複扣兌獎）：
 * 抽屜應有現金 = 固定底金 + 電腦銷售 - 電腦兌獎 - 立即型兌獎 + 運彩淨額 + 實掃刮刮樂總賣額 + 現金調整淨額
 */
export function calcShiftReconciliation(
  input: ShiftReconciliationInput,
): ShiftReconciliationResult {
  const openingFloat = Math.round(input.openingFloat || 0);
  const terminalLottoSales = Math.round(input.terminalLottoSales || 0);
  const terminalLottoPayout = Math.round(input.terminalLottoPayout || 0);
  const terminalScratchPayout = Math.round(input.terminalScratchPayout || 0);
  const terminalSportsSales = Math.round(input.terminalSportsSales || 0);
  const terminalSportsPayout = Math.round(input.terminalSportsPayout || 0);
  const scratchSalesTotal = Math.round(input.scratchSalesTotal || 0);
  const cashAdjNet = Math.round(input.cashAdjNet || 0);

  const terminalSportsNet = terminalSportsSales - terminalSportsPayout;
  const expectedCash =
    openingFloat +
    terminalLottoSales -
    terminalLottoPayout -
    terminalScratchPayout +
    terminalSportsNet +
    scratchSalesTotal +
    cashAdjNet;

  const actualCash =
    input.actualCash != null && !Number.isNaN(input.actualCash)
      ? Math.round(input.actualCash)
      : null;
  const cashDiff = actualCash != null ? actualCash - expectedCash : null;

  return {
    terminalSportsNet,
    expectedCash,
    actualCash,
    cashDiff,
  };
}

export interface ProfitSummary {
  soldCount: number;
  voidedCount: number;
  scratchRevenue: number;
  scratchCost: number;
  grossProfit: number;
  grossMarginRate: number;
  miscExpenseTotal: number; // 負數或 0
  salesAllowanceTotal: number; // 負數或 0
  netAfterExpenses: number;
}

/**
 * 老闆端簡易毛利試算：僅計入 status === 'sold' 之明細，並對照當班雜支與銷貨折讓。
 */
export function calcProfitSummary(
  items: SaleItem[],
  adjustments: CashAdjustment[],
): ProfitSummary {
  let soldCount = 0;
  let voidedCount = 0;
  let scratchRevenue = 0;
  let scratchCost = 0;

  for (const item of items) {
    if (item.status === 'sold') {
      soldCount += 1;
      scratchRevenue += item.faceValue;
      scratchCost += item.unitCost;
    } else {
      voidedCount += 1;
    }
  }

  scratchCost = round2(scratchCost);
  const grossProfit = round2(scratchRevenue - scratchCost);
  const grossMarginRate =
    scratchRevenue > 0 ? round2((grossProfit / scratchRevenue) * 100) : 0;

  let miscExpenseTotal = 0;
  let salesAllowanceTotal = 0;
  for (const adj of adjustments) {
    if (adj.adjType === 'misc_expense') miscExpenseTotal += adj.amount;
    if (adj.adjType === 'sales_allowance') salesAllowanceTotal += adj.amount;
  }

  const netAfterExpenses = round2(grossProfit + miscExpenseTotal + salesAllowanceTotal);

  return {
    soldCount,
    voidedCount,
    scratchRevenue,
    scratchCost,
    grossProfit,
    grossMarginRate,
    miscExpenseTotal,
    salesAllowanceTotal,
    netAfterExpenses,
  };
}
