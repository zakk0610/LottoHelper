import { describe, expect, it } from 'vitest';
import { calcCheckoutSummary } from './checkout';
import {
  calcPackCostFromRate,
  calcRateFromPackCost,
  getDefaultTicketsPerPack,
} from './cost';
import { calcProfitSummary, calcShiftReconciliation } from './shift';
import type { CashAdjustment, SaleItem } from '../../data/types';

describe('Cost & Default Pack Size Calculations', () => {
  it('returns user-confirmed default tickets per pack by face value', () => {
    expect(getDefaultTicketsPerPack(100)).toBe(100);
    expect(getDefaultTicketsPerPack(200)).toBe(100);
    expect(getDefaultTicketsPerPack(300)).toBe(100);
    expect(getDefaultTicketsPerPack(500)).toBe(50);
    expect(getDefaultTicketsPerPack(1000)).toBe(25);
    expect(getDefaultTicketsPerPack(2000)).toBe(16);
  });

  it('converts bidirectionally between per-pack cost rate (%) and cost amount', () => {
    const fromRate = calcPackCostFromRate(2000, 16, 92);
    expect(fromRate.packFaceTotal).toBe(32000);
    expect(fromRate.packCost).toBe(29440);
    expect(fromRate.unitCost).toBe(1840);

    const fromCost = calcRateFromPackCost(200, 100, 18000);
    expect(fromCost.costRate).toBe(90);
    expect(fromCost.unitCost).toBe(180);
  });
});

describe('Combined Checkout Change Calculator (Three-in-One)', () => {
  it('calculates normal collection and change due', () => {
    const res = calcCheckoutSummary({
      scratchSales: 600,
      helperTerminalSales: 200,
      helperTerminalPrize: 300,
      cashReceived: 1000,
    });
    expect(res.helperNetCollect).toBe(500);
    expect(res.payoutToCustomer).toBe(0);
    expect(res.changeDue).toBe(500);
    expect(res.shortfall).toBe(0);
  });

  it('supports negative collect (prize > purchase, pay cash to customer)', () => {
    const res = calcCheckoutSummary({
      scratchSales: 200,
      helperTerminalSales: 0,
      helperTerminalPrize: 1000,
    });
    expect(res.helperNetCollect).toBe(-800);
    expect(res.payoutToCustomer).toBe(800);
    expect(res.changeDue).toBeNull();
  });
});

describe('Three-in-One Shift Reconciliation & Gross Profit', () => {
  it('computes expected cash and cash diff accurately without double-counting', () => {
    const recon = calcShiftReconciliation({
      openingFloat: 20000,
      terminalLottoSales: 15000,
      terminalLottoPayout: 3200,
      terminalScratchPayout: 4500,
      terminalSportsSales: 8000,
      terminalSportsPayout: 2500,
      scratchSalesTotal: 12400,
      cashAdjNet: -600, // e.g., -1000 expense + 400 float_in
      actualCash: 44550,
    });
    // 20000 + 15000 - 3200 - 4500 + (8000 - 2500) + 12400 - 600 = 44600
    expect(recon.terminalSportsNet).toBe(5500);
    expect(recon.expectedCash).toBe(44600);
    expect(recon.cashDiff).toBe(-50);
  });

  it('excludes voided items from gross profit and includes expenses/allowances', () => {
    const items: SaleItem[] = [
      {
        saleItemId: '1',
        storeId: 's',
        txId: 't1',
        packId: 'p1',
        gameId: 'g1',
        barcodeRaw: '5174103650000400',
        barcodeFormatted: '5174-1-036500-004-0-0',
        bookNo: '036500',
        ticketNo: '004',
        faceValue: 200,
        unitCost: 184,
        soldVia: 'single',
        status: 'sold',
        createdAt: '',
      },
      {
        saleItemId: '2',
        storeId: 's',
        txId: 't1',
        packId: 'p1',
        gameId: 'g1',
        barcodeRaw: '5174103650000509',
        barcodeFormatted: '5174-1-036500-005-0-9',
        bookNo: '036500',
        ticketNo: '005',
        faceValue: 200,
        unitCost: 184,
        soldVia: 'single',
        status: 'voided',
        voidReason: '未刮退票',
        createdAt: '',
      },
    ];
    const adjustments: CashAdjustment[] = [
      {
        adjId: 'a1',
        storeId: 's',
        shiftId: 'sh1',
        adjType: 'misc_expense',
        amount: -10,
        note: '文具',
        actorId: 'u1',
        createdAt: '',
      },
    ];

    const profit = calcProfitSummary(items, adjustments);
    expect(profit.soldCount).toBe(1);
    expect(profit.voidedCount).toBe(1);
    expect(profit.scratchRevenue).toBe(200);
    expect(profit.scratchCost).toBe(184);
    expect(profit.grossProfit).toBe(16);
    expect(profit.grossMarginRate).toBe(8);
    expect(profit.netAfterExpenses).toBe(6);
  });
});
