import { useMemo, useState } from 'react';
import {
  AlertOctagon,
  Banknote,
  Calculator,
  CheckCircle2,
  Layers,
  Receipt,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { CashAdjustmentModal } from '../components/CashAdjustmentModal';
import { QuickCreateGameModal } from '../components/QuickCreateGameModal';
import { ScannerView } from '../components/ScannerView';
import { isCheckoutConflictError } from '../data/localRepository';
import type { CheckoutItemInput } from '../data/repository';
import type { CartEntry, Game, SaleItem, Transaction } from '../data/types';
import type { ParsedBackItf16 } from '../lib/barcode/parser';
import { buildRemainingPackTickets } from '../lib/barcode/wholePack';
import { calcCheckoutSummary } from '../lib/calculations/checkout';
import { playBeep, speakText, vibrate } from '../lib/scanner/feedback';
import { useApp } from '../stores/AppContext';

type ScanMode = 'single' | 'whole_pack' | 'void_lookup';

const VOID_REASON_PRESETS = ['客人未刮換票', '誤掃重複結帳', '客人取消購買', '操作失誤'];

interface PendingWholePack {
  game: Game;
  parsed: ParsedBackItf16;
  packId?: string;
  totalTickets: number;
  alreadySoldCount: number;
  remaining: Array<{ barcodeRaw: string; barcodeFormatted: string; ticketNo: string }>;
}

interface VoidTarget {
  tx: Transaction;
  items: SaleItem[];
  preselectedIds: string[];
}

export function PosPage() {
  const {
    repo,
    snapshot,
    deviceId,
    currentUser,
    openShift,
    gamesByCode,
    gamesById,
    usersById,
    voiceEnabled,
    showBanner,
    cart,
    setCart,
    clearCart,
  } = useApp();

  const [scanMode, setScanMode] = useState<ScanMode>('single');
  const [pendingUnknown, setPendingUnknown] = useState<ParsedBackItf16 | null>(null);
  const [pendingWholePack, setPendingWholePack] = useState<PendingWholePack | null>(null);
  const [conflictBarcodes, setConflictBarcodes] = useState<Set<string>>(new Set());

  // Combined checkout helper (terminal sales + prize offset + cash received)
  const [helperOpen, setHelperOpen] = useState(false);
  const [helperTerminalSales, setHelperTerminalSales] = useState<number>(0);
  const [helperTerminalPrize, setHelperTerminalPrize] = useState<number>(0);
  const [cashReceivedStr, setCashReceivedStr] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Cash adjustment modal & Void modal
  const [cashAdjOpen, setCashAdjOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<VoidTarget | null>(null);
  const [selectedVoidIds, setSelectedVoidIds] = useState<Set<string>>(new Set());
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  // Derived cart totals
  const cartSummary = useMemo(() => {
    let totalTickets = 0;
    let scratchSales = 0;
    const byFace: Record<number, number> = {};
    for (const entry of cart) {
      totalTickets += entry.ticketCount;
      scratchSales += entry.subtotal;
      byFace[entry.faceValue] = (byFace[entry.faceValue] || 0) + entry.ticketCount;
    }
    const faceChips = Object.entries(byFace)
      .map(([face, count]) => ({ face: Number(face), count }))
      .sort((a, b) => a.face - b.face);
    return { totalTickets, scratchSales, faceChips };
  }, [cart]);

  const checkoutCalc = useMemo(
    () =>
      calcCheckoutSummary({
        scratchSales: cartSummary.scratchSales,
        helperTerminalSales,
        helperTerminalPrize,
        cashReceived: cashReceivedStr.trim() === '' ? null : Number(cashReceivedStr),
      }),
    [cartSummary.scratchSales, helperTerminalSales, helperTerminalPrize, cashReceivedStr],
  );

  // Current shift transactions & items
  const shiftTransactions = useMemo(() => {
    if (!snapshot || !openShift) return [];
    const itemsByTx = new Map<string, SaleItem[]>();
    for (const item of snapshot.saleItems) {
      const list = itemsByTx.get(item.txId) || [];
      list.push(item);
      itemsByTx.set(item.txId, list);
    }
    return snapshot.transactions
      .filter((t) => t.shiftId === openShift.shiftId)
      .slice(0, 30)
      .map((tx) => ({
        tx,
        items: itemsByTx.get(tx.txId) || [],
      }));
  }, [snapshot, openShift]);

  const openVoidModalForTx = (tx: Transaction, preselectedIds?: string[]) => {
    if (!snapshot) return;
    const items = snapshot.saleItems.filter((s) => s.txId === tx.txId);
    const activeIds = items.filter((s) => s.status === 'sold').map((s) => s.saleItemId);
    if (activeIds.length === 0) {
      showBanner('這筆交易的票券皆已作廢', 'warn');
      return;
    }
    const initialSelected = preselectedIds?.length ? preselectedIds : activeIds;
    setVoidTarget({ tx, items, preselectedIds: initialSelected });
    setSelectedVoidIds(new Set(initialSelected));
    setVoidReason('');
  };

  const addSingleTicketToCart = async (parsed: ParsedBackItf16, game: Game) => {
    // 1. Check in-cart duplicate (single or inside whole_pack entry)
    const inCart = cart.some(
      (c) =>
        (c.kind === 'single' && c.barcodeRaw === parsed.canonicalId) ||
        (c.kind === 'whole_pack' &&
          c.remainingBarcodes?.some((r) => r.barcodeRaw === parsed.canonicalId)),
    );
    if (inCart) {
      playBeep('dup');
      vibrate([120, 60, 120]);
      showBanner(`⚠️ 購物車內已有 ${parsed.bookNo}-${parsed.ticketNo}`, 'dup');
      speakText('購物車重複', voiceEnabled);
      return;
    }

    // 2. Check database already-sold duplicate
    const existingSold = await repo.findSoldItemByBarcode(parsed.canonicalId);
    if (existingSold) {
      playBeep('dup');
      vibrate([140, 60, 140]);
      const soldTime = new Date(existingSold.createdAt).toLocaleTimeString('zh-TW', {
        hour12: false,
      });
      showBanner(
        `🚫 重複掃描！${parsed.bookNo}-${parsed.ticketNo} 已於 ${soldTime} 售出`,
        'dup',
        3200,
      );
      speakText('重複掃描，已售出', voiceEnabled);
      return;
    }

    const entry: CartEntry = {
      kind: 'single',
      key: parsed.canonicalId,
      gameId: game.gameId,
      gameCode: game.gameCode,
      gameName: game.name,
      faceValue: game.faceValue,
      edition: parsed.edition,
      reservedDigit: parsed.reserved,
      bookNo: parsed.bookNo,
      barcodeRaw: parsed.canonicalId,
      barcodeFormatted: parsed.formatted,
      ticketNo: parsed.ticketNo,
      ticketCount: 1,
      subtotal: game.faceValue,
      addedAt: Date.now(),
    };
    setCart((prev) => [entry, ...prev]);
    playBeep('ok');
    vibrate(45);
    showBanner(`✅ ${game.name} #${parsed.ticketNo}（$${game.faceValue}）`, 'ok');
    speakText(`${game.faceValue}元`, voiceEnabled);
  };

  const prepareWholePack = (parsed: ParsedBackItf16, game: Game) => {
    if (!snapshot) return;
    const packKey = `pack:${game.gameCode}:${parsed.bookNo}`;
    if (cart.some((c) => c.key === packKey)) {
      playBeep('dup');
      showBanner(`⚠️ 本號 ${parsed.bookNo} 整本已在購物車內`, 'dup');
      return;
    }

    const existingPack = snapshot.packs.find(
      (p) => p.gameId === game.gameId && p.bookNo === parsed.bookNo,
    );
    const totalTickets = existingPack?.totalTickets || game.ticketsPerPack;

    // Collect already sold ticketNos in DB + any single tickets of same pack already in cart
    const soldTicketNos = new Set<string>();
    for (const s of snapshot.saleItems) {
      if (s.status === 'sold' && s.gameId === game.gameId && s.bookNo === parsed.bookNo) {
        soldTicketNos.add(s.ticketNo);
      }
    }
    for (const c of cart) {
      if (c.kind === 'single' && c.gameId === game.gameId && c.bookNo === parsed.bookNo && c.ticketNo) {
        soldTicketNos.add(c.ticketNo);
      }
    }

    const remaining = buildRemainingPackTickets({
      gameCode: game.gameCode,
      edition: existingPack?.edition || parsed.edition,
      bookNo: parsed.bookNo,
      reservedDigit: existingPack?.reservedDigit || parsed.reserved,
      totalTickets,
      ticketNoStart: game.ticketNoStart,
      soldTicketNos,
      observedTicketNo: parsed.ticketNo,
    });

    if (remaining.length === 0) {
      playBeep('dup');
      showBanner(`⚠️ ${game.name} 本號 ${parsed.bookNo} 已無剩餘可售票券`, 'dup');
      return;
    }

    playBeep('ok');
    vibrate(55);
    setPendingWholePack({
      game,
      parsed,
      packId: existingPack?.packId,
      totalTickets,
      alreadySoldCount: soldTicketNos.size,
      remaining,
    });
  };

  const confirmAddWholePack = () => {
    if (!pendingWholePack) return;
    const { game, parsed, packId, remaining } = pendingWholePack;
    const subtotal = remaining.length * game.faceValue;
    const entry: CartEntry = {
      kind: 'whole_pack',
      key: `pack:${game.gameCode}:${parsed.bookNo}`,
      gameId: game.gameId,
      gameCode: game.gameCode,
      gameName: game.name,
      faceValue: game.faceValue,
      edition: parsed.edition,
      reservedDigit: parsed.reserved,
      bookNo: parsed.bookNo,
      packId,
      remainingBarcodes: remaining,
      ticketCount: remaining.length,
      subtotal,
      addedAt: Date.now(),
    };
    setCart((prev) => [entry, ...prev]);
    setPendingWholePack(null);
    setScanMode('single');
    showBanner(
      `✅ 已加入整本：${game.name} ${remaining.length} 張（$${subtotal.toLocaleString()}）`,
      'ok',
    );
    speakText(`整本${remaining.length}張，${subtotal}元`, voiceEnabled);
  };

  const handleBarcode = async (parsed: ParsedBackItf16) => {
    // Mode 3: Scan sold ticket to quickly open void dialog
    if (scanMode === 'void_lookup') {
      const sold = await repo.findSoldItemByBarcode(parsed.canonicalId);
      if (!sold || !snapshot) {
        playBeep('warn');
        showBanner(`查無此票（${parsed.bookNo}-${parsed.ticketNo}）的已售紀錄`, 'warn');
        return;
      }
      const tx = snapshot.transactions.find((t) => t.txId === sold.txId);
      if (!tx) {
        showBanner('找不到對應的交易主檔', 'warn');
        return;
      }
      playBeep('ok');
      openVoidModalForTx(tx, [sold.saleItemId]);
      setScanMode('single');
      return;
    }

    const game = gamesByCode.get(parsed.gameCode);
    if (!game) {
      playBeep('ok');
      vibrate(45);
      showBanner(`🆕 掃到新款 ${parsed.gameCode}，3 秒建檔後自動加入`, 'ok');
      setPendingUnknown(parsed);
      return;
    }

    if (scanMode === 'whole_pack') {
      prepareWholePack(parsed, game);
    } else {
      await addSingleTicketToCart(parsed, game);
    }
  };

  const handleCheckout = async () => {
    if (!currentUser) return;
    if (!openShift) {
      showBanner('目前尚未開班，請先至「交班對帳」開班', 'warn');
      return;
    }
    if (cart.length === 0) return;

    const expandedItems: CheckoutItemInput[] = cart.flatMap<CheckoutItemInput>((entry) => {
      if (entry.kind === 'single') {
        return [
          {
            gameId: entry.gameId,
            edition: entry.edition,
            reservedDigit: entry.reservedDigit,
            bookNo: entry.bookNo,
            ticketNo: entry.ticketNo!,
            barcodeRaw: entry.barcodeRaw!,
            barcodeFormatted: entry.barcodeFormatted!,
            soldVia: 'single' as const,
          },
        ];
      }
      return (entry.remainingBarcodes || []).map((r) => ({
        gameId: entry.gameId,
        edition: entry.edition,
        reservedDigit: entry.reservedDigit,
        bookNo: entry.bookNo,
        ticketNo: r.ticketNo,
        barcodeRaw: r.barcodeRaw,
        barcodeFormatted: r.barcodeFormatted,
        soldVia: 'whole_pack' as const,
      }));
    });

    try {
      setSubmitting(true);
      setConflictBarcodes(new Set());
      const res = await repo.checkout({
        shiftId: openShift.shiftId,
        deviceId,
        cashierId: currentUser.userId,
        items: expandedItems,
        helperTerminalSales,
        helperTerminalPrize,
      });

      clearCart();
      setHelperTerminalSales(0);
      setHelperTerminalPrize(0);
      setCashReceivedStr('');
      setHelperOpen(false);
      playBeep('ok');
      vibrate([40, 30, 60]);
      showBanner(
        `✅ 結帳完成！刮刮樂 $${res.transaction.scratchSales.toLocaleString()}（${res.items.length} 張）`,
        'ok',
        2600,
      );
      speakText(`結帳完成，${res.transaction.scratchSales}元`, voiceEnabled);
    } catch (err) {
      if (isCheckoutConflictError(err)) {
        playBeep('dup');
        vibrate([150, 70, 150, 70, 150]);
        const conflictSet = new Set(err.conflicts.map((c) => c.barcodeRaw));
        setConflictBarcodes(conflictSet);
        showBanner(
          `🚫 跨機衝突攔截！有 ${err.conflicts.length} 張已被其他裝置搶先售出，請移除紅框票券再結帳`,
          'dup',
          4000,
        );
        speakText('注意，有票券已被其他手機售出', voiceEnabled);
      } else {
        showBanner(err instanceof Error ? err.message : '結帳失敗', 'dup');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const removeConflictingCartItems = () => {
    setCart((prev) =>
      prev.filter((entry) => {
        if (entry.kind === 'single') {
          return !conflictBarcodes.has(entry.barcodeRaw || '');
        }
        return !entry.remainingBarcodes?.some((r) => conflictBarcodes.has(r.barcodeRaw));
      }),
    );
    setConflictBarcodes(new Set());
    showBanner('已移除衝突票券，可重新結帳', 'ok');
  };

  const handleConfirmVoid = async () => {
    if (!voidTarget || !currentUser) return;
    if (selectedVoidIds.size === 0) {
      showBanner('請至少勾選一張要作廢的票券', 'warn');
      return;
    }
    if (!voidReason.trim()) {
      showBanner('請填寫作廢原因（必填）', 'warn');
      return;
    }

    try {
      setVoiding(true);
      const res = await repo.voidSaleItems({
        saleItemIds: Array.from(selectedVoidIds),
        reason: voidReason.trim(),
        actorId: currentUser.userId,
        allowLockedShift: currentUser.role === 'owner',
      });
      setVoidTarget(null);
      playBeep('ok');
      showBanner(
        `✅ 已作廢 ${res.voidedCount} 張（沖正 $${res.refundedAmount.toLocaleString()}），序號已釋放可重賣`,
        'ok',
        3200,
      );
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '作廢失敗', 'dup');
    } finally {
      setVoiding(false);
    }
  };

  if (!snapshot) return null;

  return (
    <div className="space-y-3">
      {/* Quick Status Strip + Cash Adj Shortcut */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-2.5">
        <div>
          <div className="text-[11px] text-slate-400">本班刮刮樂實掃累計</div>
          <div className="font-mono text-lg font-extrabold text-emerald-400">
            ${(openShift?.scratchSalesTotal || 0).toLocaleString()}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCashAdjOpen(true)}
          disabled={!openShift}
          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-bold text-amber-300 disabled:opacity-40"
        >
          <Banknote className="h-4 w-4" />
          現金調整 (±)
        </button>
      </div>

      {!openShift && (
        <div className="rounded-2xl border border-red-800/70 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200">
          目前尚無開啟中的班別，請先切換到下方「交班對帳」分頁開班，即可開始結帳。
        </div>
      )}

      {/* Scan Mode Tabs */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-slate-800 bg-slate-900 p-1">
        <button
          type="button"
          onClick={() => setScanMode('single')}
          className={`rounded-xl py-2 text-xs font-bold transition ${
            scanMode === 'single'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          單張連掃
        </button>
        <button
          type="button"
          onClick={() => setScanMode('whole_pack')}
          className={`inline-flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-bold transition ${
            scanMode === 'whole_pack'
              ? 'bg-sky-400 text-slate-950'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          整本賣
        </button>
        <button
          type="button"
          onClick={() => setScanMode('void_lookup')}
          className={`inline-flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-bold transition ${
            scanMode === 'void_lookup'
              ? 'bg-rose-500 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          掃票退換
        </button>
      </div>

      {/* Scanner */}
      <ScannerView
        compact
        paused={Boolean(pendingUnknown || pendingWholePack || voidTarget || cashAdjOpen)}
        hint={
          scanMode === 'whole_pack'
            ? '整本賣模式：掃該本任 1 張背面條碼，自動扣已售並售出剩餘全數'
            : scanMode === 'void_lookup'
              ? '掃票退換模式：掃描已結帳未刮票券，快速反查並作廢釋放'
              : '收銀模式：翻至背面掃 16 碼長條碼（支援一機一客獨立購物車）'
        }
        onValidBarcode={(parsed) => void handleBarcode(parsed)}
      />

      {/* Conflict Alert Banner */}
      {conflictBarcodes.size > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-red-600 bg-red-950/70 px-3 py-2.5 text-xs text-red-100">
          <div className="flex items-center gap-2">
            <AlertOctagon className="h-4 w-4 shrink-0 text-red-400" />
            <span>
              偵測到 <strong>{conflictBarcodes.size}</strong> 張跨機搶掃衝突票券
            </span>
          </div>
          <button
            type="button"
            onClick={removeConflictingCartItems}
            className="shrink-0 rounded-lg bg-red-600 px-2.5 py-1 font-bold text-white"
          >
            一鍵移除
          </button>
        </div>
      )}

      {/* Active Cart Card */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-white">
              目前購物車（{cartSummary.totalTickets} 張）
            </h2>
            <span className="font-mono text-sm font-extrabold text-amber-400">
              ${cartSummary.scratchSales.toLocaleString()}
            </span>
          </div>
          {cart.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm('確定清空目前購物車嗎？')) {
                  clearCart();
                  setConflictBarcodes(new Set());
                }
              }}
              className="text-xs font-semibold text-slate-400 hover:text-red-400"
            >
              清空
            </button>
          )}
        </div>

        {/* Denomination Chips */}
        {cartSummary.faceChips.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {cartSummary.faceChips.map((chip) => (
              <span
                key={chip.face}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs font-bold text-slate-200"
              >
                ${chip.face.toLocaleString()}
                <strong className="ml-1 text-amber-400">× {chip.count}</strong>
              </span>
            ))}
          </div>
        )}

        {/* Cart Items List */}
        {cart.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-6 text-center text-xs text-slate-500">
            購物車是空的，掃描刮刮樂背面條碼即可開始結帳
          </div>
        ) : (
          <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
            {cart.map((entry) => {
              const isConflict =
                entry.kind === 'single'
                  ? conflictBarcodes.has(entry.barcodeRaw || '')
                  : Boolean(
                      entry.remainingBarcodes?.some((r) =>
                        conflictBarcodes.has(r.barcodeRaw),
                      ),
                    );
              return (
                <div
                  key={entry.key}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                    isConflict
                      ? 'border-red-500 bg-red-950/60'
                      : 'border-slate-800 bg-slate-950/70'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {entry.kind === 'whole_pack' && (
                        <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                          整本 {entry.ticketCount} 張
                        </span>
                      )}
                      <span className="truncate text-sm font-bold text-slate-100">
                        {entry.gameName}
                      </span>
                      <span className="font-mono text-xs font-semibold text-amber-400">
                        {entry.kind === 'single'
                          ? `${entry.bookNo}-#${entry.ticketNo}`
                          : `本號 ${entry.bookNo}`}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                      {entry.kind === 'single'
                        ? entry.barcodeFormatted
                        : `單張 $${entry.faceValue} × 剩餘 ${entry.ticketCount} 張`}
                    </div>
                    {isConflict && (
                      <div className="mt-0.5 text-[11px] font-bold text-red-400">
                        ⚠️ 此票已被其他裝置售出，請移除
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-sm font-extrabold text-emerald-400">
                      ${entry.subtotal.toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) => prev.filter((c) => c.key !== entry.key))
                      }
                      className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:border-red-500 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Three-in-One Combined Checkout Change Helper */}
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/80">
          <button
            type="button"
            onClick={() => setHelperOpen((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-2 text-xs font-bold text-slate-300"
          >
            <span className="inline-flex items-center gap-1.5">
              <Calculator className="h-3.5 w-3.5 text-sky-400" />
              合買找零試算（電腦／運彩＋已刷兌獎折抵）
            </span>
            <span className="text-sky-400">
              {helperTerminalSales > 0 || helperTerminalPrize > 0
                ? `機台 +$${helperTerminalSales} / 折抵 -$${helperTerminalPrize}`
                : helperOpen
                  ? '收合'
                  : '展開'}
            </span>
          </button>

          {helperOpen && (
            <div className="space-y-2.5 border-t border-slate-800 p-3">
              <p className="text-[11px] text-slate-400">
                以下金額僅供本筆合併算找零，<strong>絕不重複計入</strong>交班日報表。
              </p>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-slate-300">
                    ＋ 電腦彩券／運彩 ($)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={helperTerminalSales || ''}
                    onChange={(e) =>
                      setHelperTerminalSales(Math.max(0, Number(e.target.value) || 0))
                    }
                    placeholder="0"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 font-mono text-sm font-bold text-white outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-rose-300">
                    － 已刷機台兌獎折抵 ($)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={helperTerminalPrize || ''}
                    onChange={(e) =>
                      setHelperTerminalPrize(Math.max(0, Number(e.target.value) || 0))
                    }
                    placeholder="0"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 font-mono text-sm font-bold text-rose-300 outline-none focus:border-rose-400"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-slate-500">快加折抵：</span>
                {[100, 200, 300, 500, 1000, 2000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setHelperTerminalPrize((prev) => prev + v)}
                    className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-bold text-rose-200"
                  >
                    +${v}
                  </button>
                ))}
                {(helperTerminalPrize > 0 || helperTerminalSales > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setHelperTerminalSales(0);
                      setHelperTerminalPrize(0);
                      setCashReceivedStr('');
                    }}
                    className="ml-auto text-[11px] font-bold text-slate-400 underline"
                  >
                    歸零
                  </button>
                )}
              </div>

              {/* Cash Received -> Change */}
              {checkoutCalc.helperNetCollect > 0 && (
                <div className="border-t border-slate-800 pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-300">
                      客人實付現金 ($)
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={cashReceivedStr}
                      onChange={(e) => setCashReceivedStr(e.target.value)}
                      placeholder="選填算找零"
                      className="w-32 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-right font-mono text-sm font-bold text-white outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap justify-end gap-1.5">
                    {[500, 1000, 2000].map((bill) => (
                      <button
                        key={bill}
                        type="button"
                        onClick={() => setCashReceivedStr(String(bill))}
                        className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-bold text-slate-200"
                      >
                        付 ${bill}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Net Collect / Payout Display */}
          <div className="flex items-center justify-between border-t border-slate-800 px-3 py-2.5">
            {checkoutCalc.helperNetCollect < 0 ? (
              <>
                <span className="text-xs font-bold text-amber-300">
                  折抵大於消費 → 應找現金給客人
                </span>
                <span className="font-mono text-xl font-black text-amber-400">
                  -${checkoutCalc.payoutToCustomer.toLocaleString()}
                </span>
              </>
            ) : checkoutCalc.helperNetCollect === 0 && cart.length > 0 ? (
              <>
                <span className="text-xs font-bold text-sky-300">剛好抵銷</span>
                <span className="font-mono text-xl font-black text-sky-400">$0</span>
              </>
            ) : (
              <>
                <div>
                  <div className="text-xs font-bold text-slate-300">本筆應收總計</div>
                  {checkoutCalc.changeDue != null && (
                    <div className="text-xs font-bold text-amber-400">
                      應找零：${checkoutCalc.changeDue.toLocaleString()}
                    </div>
                  )}
                  {checkoutCalc.shortfall > 0 && (
                    <div className="text-xs font-bold text-red-400">
                      還少收：${checkoutCalc.shortfall.toLocaleString()}
                    </div>
                  )}
                </div>
                <span className="font-mono text-xl font-black text-emerald-400">
                  ${checkoutCalc.helperNetCollect.toLocaleString()}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Checkout CTA */}
        <button
          type="button"
          disabled={cart.length === 0 || submitting || !openShift}
          onClick={() => void handleCheckout()}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-3.5 text-base font-black text-slate-950 shadow-lg shadow-emerald-500/20 transition active:scale-[0.99] disabled:opacity-40"
        >
          <CheckCircle2 className="h-5 w-5" />
          {submitting
            ? '寫入結帳中⋯'
            : `確認結帳（刮刮樂 $${cartSummary.scratchSales.toLocaleString()}）`}
        </button>
      </section>

      {/* Current Shift Transactions (for Void / Resell) */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Receipt className="h-4 w-4 text-slate-400" />
            <h2 className="text-sm font-bold text-slate-200">
              本班結帳紀錄（點擊可退換作廢）
            </h2>
          </div>
          <span className="text-xs text-slate-500">最新 {shiftTransactions.length} 筆</span>
        </div>

        {shiftTransactions.length === 0 ? (
          <div className="py-5 text-center text-xs text-slate-500">本班尚無結帳紀錄</div>
        ) : (
          <div className="space-y-2">
            {shiftTransactions.map(({ tx, items }) => {
              const activeCount = items.filter((i) => i.status === 'sold').length;
              const cashierName = usersById.get(tx.cashierId)?.name || '店員';
              const timeStr = new Date(tx.createdAt).toLocaleTimeString('zh-TW', {
                hour12: false,
              });
              return (
                <div
                  key={tx.txId}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs text-slate-400">{timeStr}</span>
                        <span className="text-xs font-semibold text-slate-300">
                          {cashierName}
                        </span>
                        {tx.status === 'voided' && (
                          <span className="rounded bg-red-950 px-1.5 py-0.5 text-[10px] font-bold text-red-300">
                            全作廢
                          </span>
                        )}
                        {tx.status === 'partially_voided' && (
                          <span className="rounded bg-amber-950 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                            部分作廢
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-400">
                        有效 {activeCount} / {items.length} 張
                        {(tx.helperTerminalSales > 0 || tx.helperTerminalPrize > 0) && (
                          <span className="ml-1.5 text-sky-400">
                            （合買試算：{tx.helperNetCollect >= 0 ? `收$${tx.helperNetCollect}` : `找客$${Math.abs(tx.helperNetCollect)}`}）
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`font-mono text-sm font-extrabold ${
                          tx.status === 'voided'
                            ? 'text-slate-500 line-through'
                            : 'text-emerald-400'
                        }`}
                      >
                        ${tx.scratchSales.toLocaleString()}
                      </span>
                      {activeCount > 0 && (
                        <button
                          type="button"
                          onClick={() => openVoidModalForTx(tx)}
                          className="rounded-lg border border-rose-800/80 bg-rose-950/60 px-2 py-1 text-xs font-bold text-rose-300"
                        >
                          退換/作廢
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Quick Create Unknown Game Modal */}
      <QuickCreateGameModal
        open={Boolean(pendingUnknown)}
        gameCode={pendingUnknown?.gameCode || ''}
        sampleFormatted={pendingUnknown?.formatted}
        onClose={() => setPendingUnknown(null)}
        onCreated={(game) => {
          const parsed = pendingUnknown;
          setPendingUnknown(null);
          if (!parsed) return;
          if (scanMode === 'whole_pack') {
            prepareWholePack(parsed, game);
          } else {
            void addSingleTicketToCart(parsed, game);
          }
        }}
      />

      {/* Whole Pack Confirmation Modal */}
      {pendingWholePack && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-3 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-sky-700/70 bg-slate-900 p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">確認整本賣（扣除已售張）</h3>
              <button
                type="button"
                onClick={() => setPendingWholePack(null)}
                className="rounded-lg p-1 text-slate-400"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-400">款式 / 本號</span>
                <span className="font-bold text-white">
                  {pendingWholePack.game.name} · {pendingWholePack.parsed.bookNo}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">整本張數 / 先前已售</span>
                <span className="font-mono text-slate-200">
                  {pendingWholePack.totalTickets} 張 / 已扣 {pendingWholePack.alreadySoldCount} 張
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-800 pt-2">
                <span className="font-bold text-sky-300">本次售出剩餘全數</span>
                <span className="font-mono text-lg font-black text-emerald-400">
                  {pendingWholePack.remaining.length} 張 = $
                  {(
                    pendingWholePack.remaining.length * pendingWholePack.game.faceValue
                  ).toLocaleString()}
                </span>
              </div>
            </div>

            <p className="mt-2 text-xs text-slate-400">
              結帳時會自動展開寫入剩餘 {pendingWholePack.remaining.length} 張完整 16 碼序號，防止日後任何一張被重複掃賣。
            </p>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setPendingWholePack(null)}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-sm font-bold text-slate-200"
              >
                取消
              </button>
              <button
                type="button"
                onClick={confirmAddWholePack}
                className="flex-[2] rounded-xl bg-sky-400 py-2.5 text-sm font-black text-slate-950"
              >
                加入購物車
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Void / Return Modal */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-3 sm:items-center">
          <div className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-2xl border border-rose-800/80 bg-slate-900 p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white">未刮退換票作廢重賣</h3>
                <p className="text-xs text-slate-400">
                  作廢後金額立即沖正、庫存回補，原序號立刻釋放可再次販售
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="rounded-lg p-1 text-slate-400"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Ticket checkboxes */}
            <div className="mb-3">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-300">
                  勾選要作廢的票券（已選 {selectedVoidIds.size} 張）
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const active = voidTarget.items
                      .filter((i) => i.status === 'sold')
                      .map((i) => i.saleItemId);
                    setSelectedVoidIds(
                      selectedVoidIds.size === active.length ? new Set() : new Set(active),
                    );
                  }}
                  className="font-bold text-amber-400"
                >
                  全選／取消
                </button>
              </div>
              <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-2">
                {voidTarget.items.map((item) => {
                  const game = gamesById.get(item.gameId);
                  const isSold = item.status === 'sold';
                  const checked = selectedVoidIds.has(item.saleItemId);
                  return (
                    <label
                      key={item.saleItemId}
                      className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs ${
                        isSold ? 'cursor-pointer hover:bg-slate-900' : 'opacity-45'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          disabled={!isSold}
                          checked={checked}
                          onChange={() => {
                            setSelectedVoidIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.saleItemId)) next.delete(item.saleItemId);
                              else next.add(item.saleItemId);
                              return next;
                            });
                          }}
                          className="h-4 w-4 accent-rose-500"
                        />
                        <div>
                          <div className="font-bold text-slate-200">
                            {game?.name || item.gameId} #{item.ticketNo}
                            {!isSold && <span className="ml-1 text-red-400">（已作廢）</span>}
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {item.barcodeFormatted}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono font-bold text-emerald-400">
                        ${item.faceValue}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Required Reason */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-rose-300">
                作廢原因（必填，將留存於稽核紀錄）
              </label>
              <div className="flex flex-wrap gap-1.5">
                {VOID_REASON_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setVoidReason(preset)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                      voidReason === preset
                        ? 'bg-rose-500 text-white'
                        : 'border border-slate-700 bg-slate-800 text-slate-300'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="或手動輸入其他原因⋯"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-rose-400"
              />
            </div>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-sm font-bold text-slate-200"
              >
                取消
              </button>
              <button
                type="button"
                disabled={voiding || selectedVoidIds.size === 0 || !voidReason.trim()}
                onClick={() => void handleConfirmVoid()}
                className="flex-[2] rounded-xl bg-rose-600 py-2.5 text-sm font-black text-white disabled:opacity-40"
              >
                {voiding ? '作廢處理中⋯' : `確認作廢 (${selectedVoidIds.size} 張)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cash Adjustment Modal */}
      <CashAdjustmentModal open={cashAdjOpen} onClose={() => setCashAdjOpen(false)} />
    </div>
  );
}
