import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { isCheckoutConflictError, LocalRepository } from './localRepository';
import { DEMO_OWNER_ID, DEMO_STAFF_ID } from './seed';
import { buildRemainingPackTickets } from '../lib/barcode/wholePack';
import { parseTaiwanScratchBarcode } from '../lib/barcode/parser';

describe('LocalRepository End-to-End Business Rules', () => {
  it('supports receive pack, per-pack cost override, checkout duplicate guard, void & resell, and shift close', async () => {
    const repo = new LocalRepository(`test_db_${Date.now()}_${Math.random()}`);
    await repo.init();

    const initial = await repo.getSnapshot();
    const openShift = initial.shifts.find((s) => s.status === 'open')!;
    const game5174 = initial.games.find((g) => g.gameCode === '5174')!;

    // 1. Receive pack with custom 90% cost rate
    const pack = await repo.receivePack({
      gameId: game5174.gameId,
      edition: '1',
      reservedDigit: '0',
      bookNo: '036500',
      totalTickets: 100,
      costRate: 90,
      packCost: 18000,
      receivedBy: DEMO_OWNER_ID,
    });
    expect(pack.costRate).toBe(90);
    expect(pack.unitCost).toBe(180);

    // Duplicate receive of same pack must be blocked
    await expect(
      repo.receivePack({
        gameId: game5174.gameId,
        edition: '1',
        reservedDigit: '0',
        bookNo: '036500',
        totalTickets: 100,
        costRate: 92,
        packCost: 18400,
        receivedBy: DEMO_OWNER_ID,
      }),
    ).rejects.toThrow(/重複入庫/);

    // 2. Checkout ticket #004
    const parsed004 = parseTaiwanScratchBarcode('5174103650000400', 'itf');
    if (parsed004.kind !== 'back_itf16') throw new Error('unexpected');

    const checkout1 = await repo.checkout({
      shiftId: openShift.shiftId,
      deviceId: 'phone-A',
      cashierId: DEMO_STAFF_ID,
      helperTerminalSales: 500,
      helperTerminalPrize: 1000,
      items: [
        {
          gameId: game5174.gameId,
          edition: parsed004.edition,
          reservedDigit: parsed004.reserved,
          bookNo: parsed004.bookNo,
          ticketNo: parsed004.ticketNo,
          barcodeRaw: parsed004.canonicalId,
          barcodeFormatted: parsed004.formatted,
          soldVia: 'single',
        },
      ],
    });
    expect(checkout1.transaction.scratchSales).toBe(200);
    expect(checkout1.transaction.helperNetCollect).toBe(-300);

    // 3. Cross-device duplicate checkout must fail with DUPLICATE_SOLD_BARCODE
    try {
      await repo.checkout({
        shiftId: openShift.shiftId,
        deviceId: 'phone-B',
        cashierId: DEMO_OWNER_ID,
        helperTerminalSales: 0,
        helperTerminalPrize: 0,
        items: [
          {
            gameId: game5174.gameId,
            edition: parsed004.edition,
            reservedDigit: parsed004.reserved,
            bookNo: parsed004.bookNo,
            ticketNo: parsed004.ticketNo,
            barcodeRaw: parsed004.canonicalId,
            barcodeFormatted: parsed004.formatted,
            soldVia: 'single',
          },
        ],
      });
      expect.fail('Expected duplicate conflict error');
    } catch (err) {
      expect(isCheckoutConflictError(err)).toBe(true);
    }

    // 4. Void ticket #004 and verify stock restored + can resell
    const voidRes = await repo.voidSaleItems({
      saleItemIds: [checkout1.items[0].saleItemId],
      reason: '客人未刮換票',
      actorId: DEMO_STAFF_ID,
    });
    expect(voidRes.voidedCount).toBe(1);
    expect(voidRes.refundedAmount).toBe(200);

    const afterVoid = await repo.getSnapshot();
    expect(afterVoid.packs.find((p) => p.packId === pack.packId)?.soldTickets).toBe(0);
    expect(afterVoid.transactions[0].status).toBe('voided');
    expect(afterVoid.transactions[0].scratchSales).toBe(0);

    // Resell ticket #004 succeeds now!
    const resell = await repo.checkout({
      shiftId: openShift.shiftId,
      deviceId: 'phone-B',
      cashierId: DEMO_OWNER_ID,
      helperTerminalSales: 0,
      helperTerminalPrize: 0,
      items: [
        {
          gameId: game5174.gameId,
          edition: parsed004.edition,
          reservedDigit: parsed004.reserved,
          bookNo: parsed004.bookNo,
          ticketNo: parsed004.ticketNo,
          barcodeRaw: parsed004.canonicalId,
          barcodeFormatted: parsed004.formatted,
          soldVia: 'single',
        },
      ],
    });
    expect(resell.items[0].status).toBe('sold');

    // 5. Whole-pack checkout remaining 99 tickets marks pack sold_out
    const remaining99 = buildRemainingPackTickets({
      gameCode: game5174.gameCode,
      edition: '1',
      bookNo: '036500',
      reservedDigit: '0',
      totalTickets: 100,
      ticketNoStart: 1,
      soldTicketNos: ['004'],
    });
    expect(remaining99).toHaveLength(99);

    await repo.checkout({
      shiftId: openShift.shiftId,
      deviceId: 'phone-A',
      cashierId: DEMO_STAFF_ID,
      helperTerminalSales: 0,
      helperTerminalPrize: 0,
      items: remaining99.map((r) => ({
        gameId: game5174.gameId,
        edition: '1',
        reservedDigit: '0',
        bookNo: '036500',
        ticketNo: r.ticketNo,
        barcodeRaw: r.barcodeRaw,
        barcodeFormatted: r.barcodeFormatted,
        soldVia: 'whole_pack',
      })),
    });

    const afterWholePack = await repo.getSnapshot();
    const updatedPack = afterWholePack.packs.find((p) => p.packId === pack.packId)!;
    expect(updatedPack.soldTickets).toBe(100);
    expect(updatedPack.status).toBe('sold_out');

    // 6. Cash adjustment + close shift & verify no double-counting of helper_* fields
    await repo.addCashAdjustment({
      shiftId: openShift.shiftId,
      adjType: 'misc_expense',
      amount: -500,
      note: '買影印紙',
      actorId: DEMO_STAFF_ID,
    });

    const { closedShift, nextShift } = await repo.closeShift({
      shiftId: openShift.shiftId,
      closedBy: DEMO_STAFF_ID,
      terminalLottoSales: 10000,
      terminalLottoPayout: 2000,
      terminalScratchPayout: 3000,
      terminalSportsSales: 4000,
      terminalSportsPayout: 1000,
      actualCash: 47500,
      reportPhotoIds: [],
      note: '早班平帳',
      openNextShift: true,
    });

    // scratchSalesTotal = 100 * 200 = 20000 (helperTerminalSales/Prize NOT double counted!)
    // expectedCash = 20000 + 10000 - 2000 - 3000 + (4000 - 1000) + 20000 - 500 = 47500
    expect(closedShift.scratchSalesTotal).toBe(20000);
    expect(closedShift.expectedCash).toBe(47500);
    expect(closedShift.cashDiff).toBe(0);
    expect(closedShift.status).toBe('locked');
    expect(nextShift?.status).toBe('open');
  });

  it('auto-creates pack when selling an unreceived ticket', async () => {
    const repo = new LocalRepository(`test_auto_${Date.now()}_${Math.random()}`);
    await repo.init();
    const snap = await repo.getSnapshot();
    const openShift = snap.shifts.find((s) => s.status === 'open')!;
    const game5162 = snap.games.find((g) => g.gameCode === '5162')!;
    const parsed = parseTaiwanScratchBarcode('5162102860406807', 'itf');
    if (parsed.kind !== 'back_itf16') throw new Error('unexpected');

    await repo.checkout({
      shiftId: openShift.shiftId,
      deviceId: 'phone-A',
      cashierId: DEMO_STAFF_ID,
      helperTerminalSales: 0,
      helperTerminalPrize: 0,
      items: [
        {
          gameId: game5162.gameId,
          edition: parsed.edition,
          reservedDigit: parsed.reserved,
          bookNo: parsed.bookNo,
          ticketNo: parsed.ticketNo,
          barcodeRaw: parsed.canonicalId,
          barcodeFormatted: parsed.formatted,
          soldVia: 'single',
        },
      ],
    });

    const after = await repo.getSnapshot();
    expect(after.packs).toHaveLength(1);
    expect(after.packs[0].isAutoCreated).toBe(true);
    expect(after.packs[0].bookNo).toBe('028604');
    expect(after.packs[0].costRate).toBe(92);
    expect(after.packs[0].soldTickets).toBe(1);
  });
});
