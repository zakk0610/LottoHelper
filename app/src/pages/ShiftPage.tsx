import { useMemo, useRef, useState } from 'react';
import {
  Banknote,
  Camera,
  CheckCircle2,
  Lock,
  PlayCircle,
  Plus,
  Trash2,
} from 'lucide-react';
import { CashAdjustmentModal, getCashAdjLabel } from '../components/CashAdjustmentModal';
import { calcShiftReconciliation } from '../lib/calculations/shift';
import { compressReportPhoto } from '../lib/media/compressPhoto';
import { useApp } from '../stores/AppContext';

interface UploadedThumb {
  photoId: string;
  dataUrl: string;
  sizeKb: number;
}

export function ShiftPage() {
  const { repo, snapshot, openShift, currentUser, usersById, showBanner } = useApp();

  // Open new shift form (when no shift is open)
  const [newOpeningFloat, setNewOpeningFloat] = useState<string>(
    String(snapshot?.store.defaultOpeningFloat ?? 20000),
  );
  const [openingShift, setOpeningShift] = useState(false);

  // Close shift form fields
  const [terminalLottoSales, setTerminalLottoSales] = useState<string>('');
  const [terminalLottoPayout, setTerminalLottoPayout] = useState<string>('');
  const [terminalScratchPayout, setTerminalScratchPayout] = useState<string>('');
  const [terminalSportsSales, setTerminalSportsSales] = useState<string>('');
  const [terminalSportsPayout, setTerminalSportsPayout] = useState<string>('');
  const [actualCashStr, setActualCashStr] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [openNextShift, setOpenNextShift] = useState<boolean>(true);
  const [thumbs, setThumbs] = useState<UploadedThumb[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [closing, setClosing] = useState(false);
  const [cashAdjOpen, setCashAdjOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const shiftAdjustments = useMemo(() => {
    if (!snapshot || !openShift) return [];
    return snapshot.cashAdjustments.filter((a) => a.shiftId === openShift.shiftId);
  }, [snapshot, openShift]);

  const shiftActiveTicketCount = useMemo(() => {
    if (!snapshot || !openShift) return 0;
    const txIds = new Set(
      snapshot.transactions
        .filter((t) => t.shiftId === openShift.shiftId)
        .map((t) => t.txId),
    );
    return snapshot.saleItems.filter(
      (s) => s.status === 'sold' && txIds.has(s.txId),
    ).length;
  }, [snapshot, openShift]);

  const recon = useMemo(() => {
    if (!openShift) return null;
    return calcShiftReconciliation({
      openingFloat: openShift.openingFloat,
      terminalLottoSales: Number(terminalLottoSales) || 0,
      terminalLottoPayout: Number(terminalLottoPayout) || 0,
      terminalScratchPayout: Number(terminalScratchPayout) || 0,
      terminalSportsSales: Number(terminalSportsSales) || 0,
      terminalSportsPayout: Number(terminalSportsPayout) || 0,
      scratchSalesTotal: openShift.scratchSalesTotal,
      cashAdjNet: openShift.cashAdjNet,
      actualCash: actualCashStr.trim() === '' ? null : Number(actualCashStr),
    });
  }, [
    openShift,
    terminalLottoSales,
    terminalLottoPayout,
    terminalScratchPayout,
    terminalSportsSales,
    terminalSportsPayout,
    actualCashStr,
  ]);

  const handleOpenNewShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    try {
      setOpeningShift(true);
      await repo.openShift({
        openingFloat: Math.max(0, Number(newOpeningFloat) || 0),
        openedBy: currentUser.userId,
      });
      showBanner('✅ 已開啟新班別，可開始收銀', 'ok');
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '開班失敗', 'dup');
    } finally {
      setOpeningShift(false);
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!openShift) return;
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    e.target.value = '';

    const remainingSlots = Math.max(0, 4 - thumbs.length);
    const toProcess = files.slice(0, remainingSlots);
    if (!toProcess.length) {
      showBanner('最多可上傳 4 張日報表照片', 'warn');
      return;
    }

    try {
      setUploadingPhoto(true);
      for (const file of toProcess) {
        const compressed = await compressReportPhoto(file);
        const saved = await repo.savePhoto({
          shiftId: openShift.shiftId,
          dataUrl: compressed.dataUrl,
          sizeBytes: compressed.sizeBytes,
        });
        setThumbs((prev) => [
          ...prev,
          {
            photoId: saved.photoId,
            dataUrl: saved.dataUrl,
            sizeKb: Math.max(1, Math.round(saved.sizeBytes / 1024)),
          },
        ]);
      }
      showBanner('✅ 日報表照片已壓縮並存證', 'ok');
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '照片處理失敗', 'dup');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openShift || !currentUser || !recon) return;
    if (actualCashStr.trim() === '') {
      showBanner('請先輸入抽屜實點現金金額再送出交班', 'warn');
      return;
    }

    const diffLabel =
      recon.cashDiff === 0
        ? '完美平帳 ($0)'
        : recon.cashDiff! > 0
          ? `多錢 +$${recon.cashDiff!.toLocaleString()}`
          : `少錢 -$${Math.abs(recon.cashDiff!).toLocaleString()}`;

    if (
      !window.confirm(
        `確定送出交班並鎖定本班帳務嗎？\n\n應有現金：$${recon.expectedCash.toLocaleString()}\n實點現金：$${(recon.actualCash ?? 0).toLocaleString()}\n班別帳差：${diffLabel}`,
      )
    ) {
      return;
    }

    try {
      setClosing(true);
      await repo.closeShift({
        shiftId: openShift.shiftId,
        closedBy: currentUser.userId,
        terminalLottoSales: Number(terminalLottoSales) || 0,
        terminalLottoPayout: Number(terminalLottoPayout) || 0,
        terminalScratchPayout: Number(terminalScratchPayout) || 0,
        terminalSportsSales: Number(terminalSportsSales) || 0,
        terminalSportsPayout: Number(terminalSportsPayout) || 0,
        actualCash: Number(actualCashStr) || 0,
        reportPhotoIds: thumbs.map((t) => t.photoId),
        note,
        openNextShift,
        nextOpeningFloat: snapshot?.store.defaultOpeningFloat ?? 20000,
      });

      // Reset form
      setTerminalLottoSales('');
      setTerminalLottoPayout('');
      setTerminalScratchPayout('');
      setTerminalSportsSales('');
      setTerminalSportsPayout('');
      setActualCashStr('');
      setNote('');
      setThumbs([]);
      showBanner(
        openNextShift
          ? '✅ 本班已交班鎖帳，並已自動開啟下一班'
          : '✅ 本班已交班鎖帳完成',
        'ok',
        3200,
      );
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '交班送出失敗', 'dup');
    } finally {
      setClosing(false);
    }
  };

  if (!snapshot) return null;

  // No open shift -> Open Shift screen
  if (!openShift) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <div className="mb-3 flex items-center gap-2.5">
          <PlayCircle className="h-6 w-6 text-emerald-400" />
          <div>
            <h2 className="text-base font-bold text-white">開啟新班別</h2>
            <p className="text-xs text-slate-400">
              確認抽屜固定零用金底後開班，即可開始收銀與記錄現金調整
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleOpenNewShift(e)} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">
              本班固定零用金底（元）
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              value={newOpeningFloat}
              onChange={(e) => setNewOpeningFloat(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 font-mono text-lg font-extrabold text-amber-400 outline-none focus:border-emerald-400"
            />
          </div>
          <button
            type="submit"
            disabled={openingShift}
            className="w-full rounded-xl bg-emerald-500 py-3 text-sm font-black text-slate-950 disabled:opacity-50"
          >
            {openingShift ? '開班中⋯' : '確認底金並開班'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Shift Header Overview */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              進行中班別
            </span>
            <div className="mt-1 text-xs text-slate-400">
              開班：{new Date(openShift.openedAt).toLocaleString('zh-TW', { hour12: false })} ·{' '}
              {usersById.get(openShift.openedBy)?.name || '人員'}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-400">固定底金</div>
            <div className="font-mono text-base font-extrabold text-amber-400">
              ${openShift.openingFloat.toLocaleString()}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-slate-800 pt-2.5">
          <div className="rounded-xl bg-slate-950/70 p-2.5">
            <div className="text-[11px] text-slate-400">
              LottoHelper 實掃刮刮樂（{shiftActiveTicketCount} 張）
            </div>
            <div className="mt-0.5 font-mono text-base font-extrabold text-emerald-400">
              +${openShift.scratchSalesTotal.toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 p-2.5">
            <div className="text-[11px] text-slate-400">
              本班現金調整淨額（{shiftAdjustments.length} 筆）
            </div>
            <div
              className={`mt-0.5 font-mono text-base font-extrabold ${
                openShift.cashAdjNet >= 0 ? 'text-sky-400' : 'text-rose-400'
              }`}
            >
              {openShift.cashAdjNet >= 0 ? '+' : '-'}$
              {Math.abs(openShift.cashAdjNet).toLocaleString()}
            </div>
          </div>
        </div>
      </section>

      {/* Cash Adjustments List */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Banknote className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white">現金調整（＋／－）</h2>
          </div>
          <button
            type="button"
            onClick={() => setCashAdjOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-black text-slate-950"
          >
            <Plus className="h-3.5 w-3.5" />
            記一筆調整
          </button>
        </div>

        {shiftAdjustments.length === 0 ? (
          <p className="py-2 text-xs text-slate-500">
            尚無現金調整（補零錢、存銀行、門市雜支、銷貨折讓可隨時登記）
          </p>
        ) : (
          <div className="space-y-1.5">
            {shiftAdjustments.map((adj) => (
              <div
                key={adj.adjId}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-bold text-slate-200">
                    {getCashAdjLabel(adj.adjType)}
                  </span>
                  {adj.note && <span className="ml-1.5 text-slate-400">· {adj.note}</span>}
                  <div className="text-[10px] text-slate-500">
                    {usersById.get(adj.actorId)?.name || '操作員'} ·{' '}
                    {new Date(adj.createdAt).toLocaleTimeString('zh-TW', { hour12: false })}
                  </div>
                </div>
                <span
                  className={`font-mono text-sm font-extrabold ${
                    adj.amount > 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {adj.amount > 0 ? '+' : '-'}${Math.abs(adj.amount).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Three-in-One Terminal Daily Report Form */}
      <form
        onSubmit={(e) => void handleCloseShift(e)}
        className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-3.5"
      >
        <div>
          <h2 className="text-sm font-bold text-white">三合一交班切帳（對照機台日報表）</h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            照熱感紙日報表原始數字由上往下抄寫，系統自動加減，絕不重複扣刮刮樂兌獎。
          </p>
        </div>

        <div className="space-y-2.5">
          {/* Lotto Terminal */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="mb-2 text-xs font-bold text-amber-300">台彩投注機日報表</div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-slate-300">
                  <span className="font-bold text-emerald-400">＋</span> 電腦彩券銷售
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={terminalLottoSales}
                  onChange={(e) => setTerminalLottoSales(e.target.value)}
                  placeholder="0"
                  className="w-36 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-right font-mono text-sm font-bold text-white outline-none focus:border-amber-400"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-slate-300">
                  <span className="font-bold text-rose-400">－</span> 電腦彩券兌獎
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={terminalLottoPayout}
                  onChange={(e) => setTerminalLottoPayout(e.target.value)}
                  placeholder="0"
                  className="w-36 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-right font-mono text-sm font-bold text-rose-300 outline-none focus:border-amber-400"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-slate-300">
                  <span className="font-bold text-rose-400">－</span> 立即型（刮刮樂）兌獎
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={terminalScratchPayout}
                  onChange={(e) => setTerminalScratchPayout(e.target.value)}
                  placeholder="0"
                  className="w-36 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-right font-mono text-sm font-bold text-rose-300 outline-none focus:border-amber-400"
                />
              </div>
            </div>
          </div>

          {/* Sports Lottery Terminal */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold text-sky-300">運動彩券機日報表</span>
              <span className="font-mono text-[11px] text-slate-400">
                淨額：{recon && recon.terminalSportsNet >= 0 ? '+' : '-'}$
                {Math.abs(recon?.terminalSportsNet || 0).toLocaleString()}
              </span>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-slate-300">
                  <span className="font-bold text-emerald-400">＋</span> 運彩銷售
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={terminalSportsSales}
                  onChange={(e) => setTerminalSportsSales(e.target.value)}
                  placeholder="0"
                  className="w-36 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-right font-mono text-sm font-bold text-white outline-none focus:border-sky-400"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-slate-300">
                  <span className="font-bold text-rose-400">－</span> 運彩兌獎
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={terminalSportsPayout}
                  onChange={(e) => setTerminalSportsPayout(e.target.value)}
                  placeholder="0"
                  className="w-36 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-right font-mono text-sm font-bold text-rose-300 outline-none focus:border-sky-400"
                />
              </div>
            </div>
          </div>

          {/* Report Photo Capture */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-slate-200">
                  日報表拍照存證（{thumbs.length}/4 張）
                </div>
                <div className="text-[11px] text-slate-400">
                  順手拍熱感紙留底供老闆對帳，自動壓縮省空間
                </div>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                multiple
                onChange={(e) => void handlePhotoSelect(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingPhoto || thumbs.length >= 4}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-600/60 bg-sky-950/60 px-3 py-2 text-xs font-bold text-sky-300 disabled:opacity-40"
              >
                <Camera className="h-4 w-4" />
                {uploadingPhoto ? '處理中⋯' : '拍照/選圖'}
              </button>
            </div>

            {thumbs.length > 0 && (
              <div className="mt-2.5 grid grid-cols-4 gap-2">
                {thumbs.map((t) => (
                  <div
                    key={t.photoId}
                    className="relative overflow-hidden rounded-lg border border-slate-700 bg-slate-900"
                  >
                    <img
                      src={t.dataUrl}
                      alt="日報表存證"
                      className="h-20 w-full object-cover"
                    />
                    <span className="absolute bottom-0.5 left-0.5 rounded bg-slate-950/80 px-1 text-[9px] text-slate-300">
                      {t.sizeKb}KB
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setThumbs((prev) => prev.filter((x) => x.photoId !== t.photoId))
                      }
                      className="absolute top-0.5 right-0.5 rounded bg-red-600/90 p-0.5 text-white"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Expected Cash & Actual Cash Diff */}
        {recon && (
          <div className="space-y-2.5 rounded-2xl border border-amber-500/40 bg-slate-950 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-300">系統試算抽屜應有現金</span>
              <span className="font-mono text-xl font-black text-amber-400">
                ${recon.expectedCash.toLocaleString()}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-2.5">
              <label className="text-xs font-bold text-white">實點抽屜現金（必填）</label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={actualCashStr}
                onChange={(e) => setActualCashStr(e.target.value)}
                placeholder="點鈔後輸入總額"
                className="w-40 rounded-xl border-2 border-emerald-500/70 bg-slate-900 px-3 py-2 text-right font-mono text-base font-extrabold text-white outline-none focus:border-emerald-400"
              />
            </div>

            {recon.cashDiff != null && (
              <div
                className={`flex items-center justify-between rounded-xl px-3 py-2 text-sm font-black ${
                  recon.cashDiff === 0
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : recon.cashDiff > 0
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'bg-red-500/20 text-red-300'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  班別現金帳差
                </span>
                <span className="font-mono text-base">
                  {recon.cashDiff === 0
                    ? '$0（完美平帳）'
                    : recon.cashDiff > 0
                      ? `+$${recon.cashDiff.toLocaleString()}（多錢）`
                      : `-$${Math.abs(recon.cashDiff).toLocaleString()}（少錢）`}
                </span>
              </div>
            )}
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-300">
            交班備註（選填）
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="例如：早班交晚班、多餘現金 $25,000 已另袋收起"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-amber-400"
          />
        </div>

        <label className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={openNextShift}
            onChange={(e) => setOpenNextShift(e.target.checked)}
            className="h-4 w-4 accent-emerald-500"
          />
          鎖帳後立即開啟下一班（自動帶入固定底金 $
          {snapshot.store.defaultOpeningFloat.toLocaleString()}）
        </label>

        <button
          type="submit"
          disabled={closing || actualCashStr.trim() === ''}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-500 py-3.5 text-base font-black text-slate-950 shadow-lg shadow-amber-500/20 disabled:opacity-40"
        >
          <Lock className="h-5 w-5" />
          {closing ? '鎖帳處理中⋯' : '送出交班並鎖定本班帳務'}
        </button>
      </form>

      <CashAdjustmentModal open={cashAdjOpen} onClose={() => setCashAdjOpen(false)} />
    </div>
  );
}
