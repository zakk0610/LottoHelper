import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Edit3,
  PackagePlus,
  RotateCcw,
  ScanBarcode,
  X,
} from 'lucide-react';
import { QuickCreateGameModal } from '../components/QuickCreateGameModal';
import { ScannerView } from '../components/ScannerView';
import type { Game, Pack } from '../data/types';
import type { ParsedBackItf16 } from '../lib/barcode/parser';
import { calcPackCostFromRate, calcRateFromPackCost } from '../lib/calculations/cost';
import { playBeep, speakText, vibrate } from '../lib/scanner/feedback';
import { useApp } from '../stores/AppContext';

const COST_RATE_PRESETS = [92, 91, 90, 89, 88];

interface PendingReceive {
  parsed: ParsedBackItf16;
  game: Game;
  totalTickets: number;
  costRate: number;
  packCost: number;
}

interface EditingPackCost {
  pack: Pack;
  game: Game;
  costRate: number;
  packCost: number;
  syncSoldItems: boolean;
}

export function InventoryPage() {
  const {
    repo,
    snapshot,
    gamesByCode,
    gamesById,
    currentUser,
    isOwner,
    voiceEnabled,
    showBanner,
  } = useApp();

  const [scannerOpen, setScannerOpen] = useState(true);
  const [pendingUnknown, setPendingUnknown] = useState<ParsedBackItf16 | null>(null);
  const [pendingReceive, setPendingReceive] = useState<PendingReceive | null>(null);
  const [editingPack, setEditingPack] = useState<EditingPackCost | null>(null);
  const [expandedGameIds, setExpandedGameIds] = useState<Record<string, boolean>>({});
  const [statusFilter, setStatusFilter] = useState<'in_stock' | 'all'>('in_stock');
  const [saving, setSaving] = useState(false);

  const openReceiveDialog = (parsed: ParsedBackItf16, game: Game) => {
    const existing = snapshot?.packs.find(
      (p) => p.gameId === game.gameId && p.bookNo === parsed.bookNo,
    );
    if (existing) {
      playBeep('dup');
      vibrate([100, 50, 100]);
      showBanner(`⚠️ 本號 ${parsed.bookNo}（${game.name}）已入庫，不可重複點帳`, 'dup');
      speakText('已經入庫過了', voiceEnabled);
      return;
    }

    const { packCost } = calcPackCostFromRate(
      game.faceValue,
      game.ticketsPerPack,
      game.defaultCostRate,
    );
    playBeep('ok');
    vibrate(45);
    speakText(`${game.name}入庫`, voiceEnabled);
    setPendingReceive({
      parsed,
      game,
      totalTickets: game.ticketsPerPack,
      costRate: game.defaultCostRate,
      packCost,
    });
  };

  const handleScanForReceive = (parsed: ParsedBackItf16) => {
    const game = gamesByCode.get(parsed.gameCode);
    if (!game) {
      playBeep('ok');
      vibrate(45);
      showBanner(`🆕 掃到新款 ${parsed.gameCode}，請先快速建檔`, 'ok');
      setPendingUnknown(parsed);
      return;
    }
    openReceiveDialog(parsed, game);
  };

  const handleConfirmReceive = async () => {
    if (!pendingReceive || !currentUser) return;
    try {
      setSaving(true);
      const { parsed, game, totalTickets, costRate, packCost } = pendingReceive;
      // 店員無法覆寫成本，固定套用款式預設成本率
      const finalRate = isOwner ? costRate : game.defaultCostRate;
      const finalCost = isOwner
        ? packCost
        : calcPackCostFromRate(game.faceValue, totalTickets, finalRate).packCost;

      await repo.receivePack({
        gameId: game.gameId,
        edition: parsed.edition,
        reservedDigit: parsed.reserved,
        bookNo: parsed.bookNo,
        totalTickets,
        costRate: finalRate,
        packCost: finalCost,
        receivedBy: currentUser.userId,
      });
      showBanner(
        `✅ 入庫成功：${game.name} 本號 ${parsed.bookNo}（${totalTickets} 張）`,
        'ok',
      );
      setExpandedGameIds((prev) => ({ ...prev, [game.gameId]: true }));
      setPendingReceive(null);
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '入庫失敗', 'dup');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePackCost = async () => {
    if (!editingPack || !currentUser) return;
    try {
      setSaving(true);
      await repo.updatePackCost({
        packId: editingPack.pack.packId,
        costRate: editingPack.costRate,
        packCost: editingPack.packCost,
        actorId: currentUser.userId,
        syncSoldItems: editingPack.syncSoldItems,
      });
      showBanner(`✅ 已更新本號 ${editingPack.pack.bookNo} 成本為 ${editingPack.costRate}%`, 'ok');
      setEditingPack(null);
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '更新成本失敗', 'dup');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleReturn = async (pack: Pack) => {
    if (!currentUser) return;
    const nextStatus = pack.status === 'returned' ? 'in_stock' : 'returned';
    const msg =
      nextStatus === 'returned'
        ? `確定將本號 ${pack.bookNo} 標記為「已退回台彩」嗎？`
        : `確定將本號 ${pack.bookNo} 恢復為「在庫」嗎？`;
    if (!window.confirm(msg)) return;
    try {
      await repo.updatePackStatus(pack.packId, nextStatus, currentUser.userId);
      showBanner(
        nextStatus === 'returned'
          ? `已標記本號 ${pack.bookNo} 退回台彩`
          : `已恢復本號 ${pack.bookNo} 在庫狀態`,
        'ok',
      );
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '更新失敗', 'dup');
    }
  };

  const summary = useMemo(() => {
    if (!snapshot) {
      return {
        inStockPacks: 0,
        remainingTickets: 0,
        remainingFaceValue: 0,
        remainingCost: 0,
        autoCreatedCount: 0,
        grouped: [] as Array<{
          game: Game;
          packs: Pack[];
          remainingTickets: number;
          remainingFaceValue: number;
          remainingCost: number;
          inStockPackCount: number;
        }>,
      };
    }

    let inStockPacks = 0;
    let remainingTickets = 0;
    let remainingFaceValue = 0;
    let remainingCost = 0;
    let autoCreatedCount = 0;

    const groupMap = new Map<string, Pack[]>();
    for (const pack of snapshot.packs) {
      if (pack.isAutoCreated) autoCreatedCount += 1;
      const game = gamesById.get(pack.gameId);
      if (!game) continue;

      if (pack.status === 'in_stock') {
        const rem = Math.max(0, pack.totalTickets - pack.soldTickets);
        inStockPacks += 1;
        remainingTickets += rem;
        remainingFaceValue += rem * game.faceValue;
        remainingCost += rem * pack.unitCost;
      }

      if (statusFilter === 'in_stock' && pack.status !== 'in_stock') continue;
      const arr = groupMap.get(pack.gameId) || [];
      arr.push(pack);
      groupMap.set(pack.gameId, arr);
    }

    const grouped = Array.from(groupMap.entries())
      .map(([gameId, packs]) => {
        const game = gamesById.get(gameId)!;
        const activePacks = packs.filter((p) => p.status === 'in_stock');
        const remTickets = activePacks.reduce(
          (sum, p) => sum + Math.max(0, p.totalTickets - p.soldTickets),
          0,
        );
        const remFace = remTickets * game.faceValue;
        const remCost = activePacks.reduce(
          (sum, p) => sum + Math.max(0, p.totalTickets - p.soldTickets) * p.unitCost,
          0,
        );
        return {
          game,
          packs,
          remainingTickets: remTickets,
          remainingFaceValue: remFace,
          remainingCost: Math.round(remCost),
          inStockPackCount: activePacks.length,
        };
      })
      .sort((a, b) => a.game.faceValue - b.game.faceValue || a.game.gameCode.localeCompare(b.game.gameCode));

    return {
      inStockPacks,
      remainingTickets,
      remainingFaceValue,
      remainingCost: Math.round(remainingCost),
      autoCreatedCount,
      grouped,
    };
  }, [snapshot, gamesById, statusFilter]);

  if (!snapshot) return null;

  return (
    <div className="space-y-3">
      {/* KPI Summary */}
      <div className={`grid gap-2 ${isOwner ? 'grid-cols-3' : 'grid-cols-2'}`}>
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3 text-center">
          <div className="text-[11px] text-slate-400">在庫本數 / 張數</div>
          <div className="mt-0.5 text-lg font-extrabold text-amber-400">
            {summary.inStockPacks} 本
          </div>
          <div className="text-[11px] text-slate-400">
            剩 {summary.remainingTickets.toLocaleString()} 張
          </div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3 text-center">
          <div className="text-[11px] text-slate-400">剩餘總面額</div>
          <div className="mt-0.5 text-lg font-extrabold text-emerald-400">
            ${summary.remainingFaceValue.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400">即時剩餘可售</div>
        </div>
        {isOwner && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3 text-center">
            <div className="text-[11px] text-slate-400">剩餘庫存成本</div>
            <div className="mt-0.5 text-lg font-extrabold text-sky-300">
              ${summary.remainingCost.toLocaleString()}
            </div>
            <div className="text-[11px] text-slate-500">僅老闆可見</div>
          </div>
        )}
      </div>

      {/* Auto-created packs alert */}
      {isOwner && summary.autoCreatedCount > 0 && (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-700/70 bg-amber-950/40 px-3 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            有 <strong>{summary.autoCreatedCount} 本</strong> 為前台收銀時自動補建（套用預設成本率），請點擊下方標記「待核對」的本號確認實際進貨成本。
          </div>
        </div>
      )}

      {/* Receive Scanner Section */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3">
        <button
          type="button"
          onClick={() => setScannerOpen((v) => !v)}
          className="flex w-full items-center justify-between text-left"
        >
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
              <PackagePlus className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-white">掃條碼進貨入庫點帳</div>
              <div className="text-[11px] text-slate-400">
                每本只需掃任意 1 張背面條碼，即可整本入庫並記錄該本成本
              </div>
            </div>
          </div>
          {scannerOpen ? (
            <ChevronUp className="h-5 w-5 text-slate-400" />
          ) : (
            <ChevronDown className="h-5 w-5 text-slate-400" />
          )}
        </button>

        {scannerOpen && (
          <div className="mt-3">
            <ScannerView
              compact
              paused={Boolean(pendingUnknown || pendingReceive || editingPack)}
              hint="進貨入庫：每本掃任 1 張背面 16 碼條碼"
              onValidBarcode={handleScanForReceive}
            />
          </div>
        )}
      </div>

      {/* Stock List Header */}
      <div className="flex items-center justify-between pt-1">
        <h2 className="text-sm font-bold text-slate-200">即時庫存清單（依款式）</h2>
        <div className="flex rounded-xl border border-slate-800 bg-slate-900 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setStatusFilter('in_stock')}
            className={`rounded-lg px-2.5 py-1 font-bold ${
              statusFilter === 'in_stock'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-400'
            }`}
          >
            僅看在庫
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`rounded-lg px-2.5 py-1 font-bold ${
              statusFilter === 'all'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-400'
            }`}
          >
            全部 ({snapshot.packs.length})
          </button>
        </div>
      </div>

      {/* Grouped Inventory Cards */}
      {summary.grouped.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 py-10 text-center">
          <ScanBarcode className="mx-auto mb-2 h-8 w-8 text-slate-600" />
          <p className="text-sm font-semibold text-slate-300">目前尚無符合條件的庫存本</p>
          <p className="mt-1 text-xs text-slate-500">
            請點上方「啟動鏡頭」或「輸入/試掃」掃進第一本刮刮樂
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {summary.grouped.map((group) => {
            const expanded = expandedGameIds[group.game.gameId] ?? true;
            return (
              <div
                key={group.game.gameId}
                className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900"
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedGameIds((prev) => ({
                      ...prev,
                      [group.game.gameId]: !expanded,
                    }))
                  }
                  className="flex w-full items-center justify-between px-3.5 py-3 text-left"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 font-mono text-xs font-extrabold text-amber-300">
                        ${group.game.faceValue}
                      </span>
                      <span className="text-sm font-bold text-white">
                        {group.game.name}
                      </span>
                      <span className="font-mono text-xs text-slate-500">
                        #{group.game.gameCode}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      在庫 {group.inStockPackCount} 本 · 剩餘{' '}
                      <strong className="text-emerald-400">
                        {group.remainingTickets} 張
                      </strong>{' '}
                      （面額 ${group.remainingFaceValue.toLocaleString()}
                      {isOwner && ` / 成本 $${group.remainingCost.toLocaleString()}`}）
                    </div>
                  </div>
                  {expanded ? (
                    <ChevronUp className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  )}
                </button>

                {expanded && (
                  <div className="divide-y divide-slate-800/80 border-t border-slate-800">
                    {group.packs.map((pack) => {
                      const rem = Math.max(0, pack.totalTickets - pack.soldTickets);
                      const pct = Math.min(
                        100,
                        Math.round((pack.soldTickets / pack.totalTickets) * 100),
                      );
                      return (
                        <div
                          key={pack.packId}
                          className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-sm font-bold text-slate-100">
                                本號 {pack.bookNo}
                              </span>
                              {pack.status === 'sold_out' && (
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-400">
                                  已售罄
                                </span>
                              )}
                              {pack.status === 'returned' && (
                                <span className="rounded bg-purple-950 px-1.5 py-0.5 text-[10px] font-bold text-purple-300">
                                  已退台彩
                                </span>
                              )}
                              {pack.isAutoCreated && (
                                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                  自動補建·待核對
                                </span>
                              )}
                            </div>

                            <div className="mt-1 flex items-center gap-2">
                              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-800">
                                <div
                                  className="h-full bg-emerald-500"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="text-xs text-slate-300">
                                剩 <strong className="text-emerald-400">{rem}</strong> /{' '}
                                {pack.totalTickets} 張（已售 {pack.soldTickets}）
                              </span>
                            </div>

                            {isOwner && (
                              <div className="mt-1 text-[11px] text-sky-300/90">
                                成本率 <strong>{pack.costRate}%</strong> · 整本 $
                                {pack.packCost.toLocaleString()} · 單張 $
                                {pack.unitCost.toLocaleString()}
                              </div>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {isOwner && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingPack({
                                    pack,
                                    game: group.game,
                                    costRate: pack.costRate,
                                    packCost: pack.packCost,
                                    syncSoldItems: true,
                                  })
                                }
                                className="flex items-center gap-1 rounded-lg border border-sky-700/60 bg-sky-950/60 px-2 py-1.5 text-xs font-bold text-sky-300"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                成本
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleToggleReturn(pack)}
                              title={pack.status === 'returned' ? '恢復在庫' : '標記退回台彩'}
                              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:border-slate-500"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Unknown Game 3-sec Quick Create Modal */}
      <QuickCreateGameModal
        open={Boolean(pendingUnknown)}
        gameCode={pendingUnknown?.gameCode || ''}
        sampleFormatted={pendingUnknown?.formatted}
        onClose={() => setPendingUnknown(null)}
        onCreated={(game) => {
          const parsed = pendingUnknown;
          setPendingUnknown(null);
          if (parsed) {
            openReceiveDialog(parsed, game);
          }
        }}
      />

      {/* Confirm Receive Pack Modal */}
      {pendingReceive && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-3 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white">確認整本進貨入庫</h3>
                <p className="text-xs text-slate-400">
                  {pendingReceive.game.name}（${pendingReceive.game.faceValue}）· 本號{' '}
                  <span className="font-mono font-bold text-amber-400">
                    {pendingReceive.parsed.bookNo}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingReceive(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5">
                  <div className="text-[11px] text-slate-400">本張數（可微調）</div>
                  <input
                    type="number"
                    min={1}
                    value={pendingReceive.totalTickets}
                    onChange={(e) => {
                      const t = Math.max(1, Number(e.target.value) || 1);
                      const { packCost } = calcPackCostFromRate(
                        pendingReceive.game.faceValue,
                        t,
                        pendingReceive.costRate,
                      );
                      setPendingReceive({ ...pendingReceive, totalTickets: t, packCost });
                    }}
                    className="mt-1 w-full bg-transparent font-mono text-lg font-extrabold text-white outline-none"
                  />
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5">
                  <div className="text-[11px] text-slate-400">整本總面額</div>
                  <div className="mt-1 font-mono text-lg font-extrabold text-emerald-400">
                    $
                    {(
                      pendingReceive.game.faceValue * pendingReceive.totalTickets
                    ).toLocaleString()}
                  </div>
                </div>
              </div>

              {isOwner ? (
                <div className="space-y-2.5 rounded-xl border border-sky-900/60 bg-sky-950/30 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-sky-300">
                      本本獨立進貨成本（預設 {pendingReceive.game.defaultCostRate}%）
                    </span>
                    <span className="text-[11px] text-slate-400">
                      單張 $
                      {Math.round(
                        (pendingReceive.packCost / pendingReceive.totalTickets) * 100,
                      ) / 100}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {COST_RATE_PRESETS.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => {
                          const { packCost } = calcPackCostFromRate(
                            pendingReceive.game.faceValue,
                            pendingReceive.totalTickets,
                            rate,
                          );
                          setPendingReceive({ ...pendingReceive, costRate: rate, packCost });
                        }}
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                          pendingReceive.costRate === rate
                            ? 'bg-sky-500 text-slate-950'
                            : 'border border-slate-700 bg-slate-800 text-slate-300'
                        }`}
                      >
                        {rate}%
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-slate-400">成本率 (%)</label>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={100}
                        value={pendingReceive.costRate}
                        onChange={(e) => {
                          const rate = Number(e.target.value) || 0;
                          const { packCost } = calcPackCostFromRate(
                            pendingReceive.game.faceValue,
                            pendingReceive.totalTickets,
                            rate,
                          );
                          setPendingReceive({ ...pendingReceive, costRate: rate, packCost });
                        }}
                        className="mt-0.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-sm font-bold text-amber-300 outline-none focus:border-sky-400"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400">整本進貨金額 ($)</label>
                      <input
                        type="number"
                        step="1"
                        min={0}
                        value={pendingReceive.packCost}
                        onChange={(e) => {
                          const cost = Math.max(0, Number(e.target.value) || 0);
                          const { costRate } = calcRateFromPackCost(
                            pendingReceive.game.faceValue,
                            pendingReceive.totalTickets,
                            cost,
                          );
                          setPendingReceive({ ...pendingReceive, packCost: cost, costRate });
                        }}
                        className="mt-0.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-sm font-bold text-white outline-none focus:border-sky-400"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-400">
                  店員模式自動套用老闆設定之預設進貨成本，無須輸入金額。
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingReceive(null)}
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-sm font-bold text-slate-200"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleConfirmReceive()}
                  className="flex-[2] rounded-xl bg-emerald-500 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50"
                >
                  {saving ? '入庫中⋯' : '確認入庫'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Owner Edit Per-Pack Cost Modal */}
      {editingPack && isOwner && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-3 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white">調整單本進貨成本</h3>
                <p className="text-xs text-slate-400">
                  {editingPack.game.name} · 本號{' '}
                  <span className="font-mono font-bold text-amber-400">
                    {editingPack.pack.bookNo}
                  </span>{' '}
                  （共 {editingPack.pack.totalTickets} 張）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPack(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {COST_RATE_PRESETS.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => {
                      const { packCost } = calcPackCostFromRate(
                        editingPack.game.faceValue,
                        editingPack.pack.totalTickets,
                        rate,
                      );
                      setEditingPack({ ...editingPack, costRate: rate, packCost });
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                      editingPack.costRate === rate
                        ? 'bg-sky-500 text-slate-950'
                        : 'border border-slate-700 bg-slate-800 text-slate-300'
                    }`}
                  >
                    {rate}%
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs text-slate-300">成本率 (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    max={100}
                    value={editingPack.costRate}
                    onChange={(e) => {
                      const rate = Number(e.target.value) || 0;
                      const { packCost } = calcPackCostFromRate(
                        editingPack.game.faceValue,
                        editingPack.pack.totalTickets,
                        rate,
                      );
                      setEditingPack({ ...editingPack, costRate: rate, packCost });
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm font-bold text-amber-300 outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300">整本進貨金額 ($)</label>
                  <input
                    type="number"
                    step="1"
                    min={0}
                    value={editingPack.packCost}
                    onChange={(e) => {
                      const cost = Math.max(0, Number(e.target.value) || 0);
                      const { costRate } = calcRateFromPackCost(
                        editingPack.game.faceValue,
                        editingPack.pack.totalTickets,
                        cost,
                      );
                      setEditingPack({ ...editingPack, packCost: cost, costRate });
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm font-bold text-white outline-none focus:border-sky-400"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={editingPack.syncSoldItems}
                  onChange={(e) =>
                    setEditingPack({ ...editingPack, syncSoldItems: e.target.checked })
                  }
                  className="h-4 w-4 accent-amber-500"
                />
                同步回溯更新此本已售明細的成本（確保毛利正確）
              </label>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditingPack(null)}
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-sm font-bold text-slate-200"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSavePackCost()}
                  className="flex-[2] rounded-xl bg-sky-500 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50"
                >
                  {saving ? '儲存中⋯' : '儲存成本'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
