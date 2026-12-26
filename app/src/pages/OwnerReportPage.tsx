import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Image as ImageIcon,
  Lock,
  RotateCcw,
  Save,
  ShieldAlert,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type { Shift, StoredPhoto } from '../data/types';
import { STANDARD_FACE_VALUES } from '../lib/calculations/cost';
import { calcProfitSummary } from '../lib/calculations/shift';
import {
  buildInventoryCsv,
  buildSaleItemsCsv,
  buildShiftsCsv,
  serializeBackupJson,
  triggerFileDownload,
  type FullBackupPayload,
} from '../lib/export/exporters';
import { useApp } from '../stores/AppContext';

export function OwnerReportPage() {
  const {
    repo,
    snapshot,
    currentUser,
    isOwner,
    gamesById,
    usersById,
    showBanner,
    clearCart,
  } = useApp();

  const [subTab, setSubTab] = useState<'profit' | 'history' | 'audit' | 'settings'>('profit');
  const [viewingPhotos, setViewingPhotos] = useState<StoredPhoto[] | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Store settings local draft
  const [storeName, setStoreName] = useState(snapshot?.store.name || '');
  const [defaultFloat, setDefaultFloat] = useState(
    String(snapshot?.store.defaultOpeningFloat ?? 20000),
  );
  const [defaultCostRate, setDefaultCostRate] = useState(
    String(snapshot?.store.defaultCostRate ?? 92),
  );
  const [defaultStart, setDefaultStart] = useState<0 | 1>(
    snapshot?.store.defaultTicketNoStart ?? 1,
  );
  const [ticketsMap, setTicketsMap] = useState<Record<number, number>>(
    snapshot?.store.defaultTicketsByFaceValue || {},
  );
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (!snapshot) return;
    setStoreName(snapshot.store.name);
    setDefaultFloat(String(snapshot.store.defaultOpeningFloat));
    setDefaultCostRate(String(snapshot.store.defaultCostRate));
    setDefaultStart(snapshot.store.defaultTicketNoStart);
    setTicketsMap(snapshot.store.defaultTicketsByFaceValue);
  }, [snapshot?.store]);

  const profitAll = useMemo(() => {
    if (!snapshot) return null;
    return calcProfitSummary(snapshot.saleItems, snapshot.cashAdjustments);
  }, [snapshot]);

  const txById = useMemo(() => {
    const map = new Map<string, (typeof snapshot extends null ? never : NonNullable<typeof snapshot>['transactions'][number])>();
    if (snapshot) {
      for (const tx of snapshot.transactions) map.set(tx.txId, tx);
    }
    return map;
  }, [snapshot]);

  if (!snapshot) return null;

  // Staff role restriction
  if (!isOwner) {
    return (
      <div className="rounded-2xl border border-amber-700/60 bg-slate-900 p-6 text-center">
        <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-amber-400" />
        <h2 className="text-base font-bold text-white">老闆限定財務與管理專區</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
          進貨成本、毛利報表、歷史交班帳差、作廢稽核紀錄與備份設定僅限「老闆（Owner）」帳號檢視。
          <br />
          若需測試老闆畫面，請點擊上方角色切換鈕切回「👑 王老闆」。
        </p>
      </div>
    );
  }

  const todayTag = new Date().toISOString().slice(0, 10);

  const handleExportSalesCsv = () => {
    const csv = buildSaleItemsCsv({
      items: snapshot.saleItems,
      gamesById,
      usersById,
      txById,
      includeCost: true,
    });
    triggerFileDownload(csv, `lottohelper_sales_${todayTag}.csv`, 'text/csv;charset=utf-8;');
    showBanner('✅ 已匯出逐張交易明細 CSV', 'ok');
  };

  const handleExportInventoryCsv = () => {
    const csv = buildInventoryCsv({
      packs: snapshot.packs,
      gamesById,
      includeCost: true,
    });
    triggerFileDownload(csv, `lottohelper_inventory_${todayTag}.csv`, 'text/csv;charset=utf-8;');
    showBanner('✅ 已匯出庫存與成本清單 CSV', 'ok');
  };

  const handleExportShiftsCsv = () => {
    const csv = buildShiftsCsv({
      shifts: snapshot.shifts,
      usersById,
    });
    triggerFileDownload(csv, `lottohelper_shifts_${todayTag}.csv`, 'text/csv;charset=utf-8;');
    showBanner('✅ 已匯出交班日結彙總 CSV', 'ok');
  };

  const handleExportJson = async () => {
    const payload = await repo.exportBackup();
    triggerFileDownload(
      serializeBackupJson(payload),
      `lottohelper_backup_${todayTag}.json`,
      'application/json;charset=utf-8;',
    );
    showBanner('✅ 已下載完整 JSON 備份檔', 'ok');
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !currentUser) return;
    if (!window.confirm('匯入備份檔將覆蓋目前本機資料（建議先匯出目前備份留底）。確定繼續嗎？')) {
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as FullBackupPayload;
      await repo.importBackup(parsed, currentUser.userId);
      clearCart();
      showBanner('✅ 備份檔還原成功', 'ok');
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '備份檔格式錯誤', 'dup');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    try {
      setSavingSettings(true);
      await repo.updateStoreSettings(
        {
          name: storeName.trim() || snapshot.store.name,
          defaultOpeningFloat: Math.max(0, Number(defaultFloat) || 20000),
          defaultCostRate: Math.max(0, Math.min(100, Number(defaultCostRate) || 92)),
          defaultTicketNoStart: defaultStart,
          defaultTicketsByFaceValue: ticketsMap,
        },
        currentUser.userId,
      );
      showBanner('✅ 門市預設設定已儲存', 'ok');
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '儲存失敗', 'dup');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleViewShiftPhotos = async (shift: Shift) => {
    const photos = await repo.getPhotosByIds(shift.reportPhotoIds);
    if (!photos.length) {
      showBanner('此班別未上傳日報表照片', 'warn');
      return;
    }
    setViewingPhotos(photos);
  };

  const handleUnlockShift = async (shift: Shift) => {
    if (!currentUser) return;
    const reason = window.prompt('請輸入解鎖此班別的原因（將寫入稽核紀錄）：');
    if (!reason || !reason.trim()) return;
    try {
      await repo.unlockShift({
        shiftId: shift.shiftId,
        actorId: currentUser.userId,
        reason: reason.trim(),
      });
      showBanner('✅ 已解鎖班別，可回交班頁重新修正', 'ok');
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '解鎖失敗', 'dup');
    }
  };

  const handleResetDemo = async () => {
    if (!window.confirm('確定要清空所有本機 Demo 測試資料並還原至初始狀態嗎？')) return;
    await repo.resetDemoData();
    clearCart();
    showBanner('✅ 已重置為初始 Demo 資料', 'ok');
  };

  return (
    <div className="space-y-3">
      {/* Sub-navigation */}
      <div className="grid grid-cols-4 gap-1 rounded-2xl border border-slate-800 bg-slate-900 p-1 text-xs font-bold">
        {[
          { id: 'profit', label: '毛利/匯出' },
          { id: 'history', label: `交班(${snapshot.shifts.length})` },
          { id: 'audit', label: `稽核(${snapshot.auditLogs.length})` },
          { id: 'settings', label: '門市設定' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubTab(item.id as typeof subTab)}
            className={`rounded-xl py-2 transition ${
              subTab === item.id
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Gross Profit & Export */}
      {subTab === 'profit' && profitAll && (
        <div className="space-y-3">
          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <h2 className="mb-3 text-sm font-bold text-white">刮刮樂累計簡易毛利試算</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-slate-950 p-3">
                <div className="text-[11px] text-slate-400">
                  已售總面額（有效 {profitAll.soldCount} 張）
                </div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-emerald-400">
                  ${profitAll.scratchRevenue.toLocaleString()}
                </div>
                <div className="text-[10px] text-slate-500">
                  已排除作廢 {profitAll.voidedCount} 張
                </div>
              </div>
              <div className="rounded-xl bg-slate-950 p-3">
                <div className="text-[11px] text-slate-400">已售進貨總成本</div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-sky-300">
                  ${profitAll.scratchCost.toLocaleString()}
                </div>
                <div className="text-[10px] text-slate-500">依各本實際成本計算</div>
              </div>
              <div className="rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-3">
                <div className="text-[11px] text-emerald-300">刮刮樂毛利</div>
                <div className="mt-0.5 font-mono text-lg font-black text-emerald-400">
                  ${profitAll.grossProfit.toLocaleString()}
                </div>
                <div className="text-[10px] text-emerald-200/80">
                  毛利率 {profitAll.grossMarginRate}%
                </div>
              </div>
              <div className="rounded-xl border border-amber-800/60 bg-amber-950/30 p-3">
                <div className="text-[11px] text-amber-300">扣除雜支與折讓後</div>
                <div className="mt-0.5 font-mono text-lg font-black text-amber-400">
                  ${profitAll.netAfterExpenses.toLocaleString()}
                </div>
                <div className="text-[10px] text-slate-400">
                  雜支 ${Math.abs(profitAll.miscExpenseTotal).toLocaleString()} · 折讓 $
                  {Math.abs(profitAll.salesAllowanceTotal).toLocaleString()}
                </div>
              </div>
            </div>
          </section>

          <section className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <h2 className="text-sm font-bold text-white">透明明細匯出與備份還原</h2>
            <p className="text-xs text-slate-400">
              CSV 檔案皆含 UTF-8 BOM，可直接用 Excel 開啟驗算每筆加總與帳差。
            </p>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                onClick={handleExportSalesCsv}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-bold text-slate-100"
              >
                <Download className="h-4 w-4 text-emerald-400" />
                交易明細 CSV
              </button>
              <button
                type="button"
                onClick={handleExportInventoryCsv}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-bold text-slate-100"
              >
                <Download className="h-4 w-4 text-sky-400" />
                庫存成本 CSV
              </button>
              <button
                type="button"
                onClick={handleExportShiftsCsv}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-bold text-slate-100"
              >
                <Download className="h-4 w-4 text-amber-400" />
                交班彙總 CSV
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-slate-800 pt-2.5">
              <button
                type="button"
                onClick={() => void handleExportJson()}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-sky-700/70 bg-sky-950/50 py-2.5 text-xs font-bold text-sky-300"
              >
                <Download className="h-4 w-4" />
                下載 JSON 完整備份
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json"
                onChange={(e) => void handleImportJson(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-bold text-slate-200"
              >
                <Upload className="h-4 w-4" />
                匯入 JSON 還原
              </button>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Shift History */}
      {subTab === 'history' && (
        <div className="space-y-2.5">
          {snapshot.shifts.map((shift) => (
            <div
              key={shift.shiftId}
              className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    {shift.status === 'open' ? (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                        進行中
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-300">
                        <Lock className="h-2.5 w-2.5" />
                        已鎖帳
                      </span>
                    )}
                    <span className="text-xs font-bold text-slate-200">
                      {new Date(shift.openedAt).toLocaleString('zh-TW', { hour12: false })}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    開班：{usersById.get(shift.openedBy)?.name || shift.openedBy}
                    {shift.closedBy &&
                      ` · 結班：${usersById.get(shift.closedBy)?.name || shift.closedBy}`}
                  </div>
                </div>

                {shift.status === 'locked' && shift.cashDiff != null && (
                  <span
                    className={`rounded-lg px-2 py-1 font-mono text-xs font-extrabold ${
                      shift.cashDiff === 0
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : shift.cashDiff > 0
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'bg-red-500/20 text-red-300'
                    }`}
                  >
                    帳差 {shift.cashDiff >= 0 ? '+' : '-'}$
                    {Math.abs(shift.cashDiff).toLocaleString()}
                  </span>
                )}
              </div>

              <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-xl bg-slate-950/70 p-2.5 text-xs">
                <div>
                  <div className="text-[10px] text-slate-500">刮刮樂實掃</div>
                  <div className="font-mono font-bold text-emerald-400">
                    ${shift.scratchSalesTotal.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">應有現金</div>
                  <div className="font-mono font-bold text-amber-400">
                    ${shift.expectedCash.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">實點現金</div>
                  <div className="font-mono font-bold text-white">
                    {shift.actualCash != null ? `$${shift.actualCash.toLocaleString()}` : '--'}
                  </div>
                </div>
              </div>

              {shift.note && (
                <div className="mt-2 text-xs text-slate-400">備註：{shift.note}</div>
              )}

              <div className="mt-2.5 flex flex-wrap gap-2">
                {shift.reportPhotoIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleViewShiftPhotos(shift)}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-700/60 bg-sky-950/50 px-2.5 py-1.5 text-xs font-bold text-sky-300"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    檢視日報表照片 ({shift.reportPhotoIds.length})
                  </button>
                )}
                {shift.status === 'locked' && (
                  <button
                    type="button"
                    onClick={() => void handleUnlockShift(shift)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-700/60 bg-amber-950/40 px-2.5 py-1.5 text-xs font-bold text-amber-300"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    老闆解鎖修正
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: Audit Logs */}
      {subTab === 'audit' && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
          <h2 className="mb-2.5 text-sm font-bold text-white">關鍵操作稽核紀錄</h2>
          {snapshot.auditLogs.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">尚無稽核紀錄</p>
          ) : (
            <div className="space-y-2">
              {snapshot.auditLogs.slice(0, 60).map((log) => (
                <div
                  key={log.logId}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-amber-300">{log.action}</span>
                    <span className="text-[10px] text-slate-500">
                      {new Date(log.createdAt).toLocaleString('zh-TW', { hour12: false })}
                    </span>
                  </div>
                  <div className="mt-0.5 text-slate-300">
                    操作者：{usersById.get(log.actorId)?.name || log.actorId}
                    {log.reason && <span className="ml-2 text-rose-300">原因：{log.reason}</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: Store Settings */}
      {subTab === 'settings' && (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
        >
          <h2 className="text-sm font-bold text-white">門市與預設規格設定</h2>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">門市名稱</label>
            <input
              type="text"
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-amber-400"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                預設固定零用金底 ($)
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={defaultFloat}
                onChange={(e) => setDefaultFloat(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm font-bold text-white outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                全域預設進貨成本率 (%)
              </label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={100}
                value={defaultCostRate}
                onChange={(e) => setDefaultCostRate(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm font-bold text-amber-300 outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">
              新款式預設張號起始碼
            </label>
            <select
              value={defaultStart}
              onChange={(e) => setDefaultStart(Number(e.target.value) === 0 ? 0 : 1)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold text-white outline-none focus:border-amber-400"
            >
              <option value={1}>001 起算（001～該本張數）</option>
              <option value={0}>000 起算（000～張數減 1）</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">
              各面額預設每本張數（可依台彩新款調整）
            </label>
            <div className="grid grid-cols-3 gap-2">
              {STANDARD_FACE_VALUES.map((face) => (
                <div
                  key={face}
                  className="rounded-xl border border-slate-800 bg-slate-950 p-2"
                >
                  <div className="text-[11px] font-bold text-amber-400">
                    ${face.toLocaleString()}
                  </div>
                  <input
                    type="number"
                    min={1}
                    value={ticketsMap[face] ?? 100}
                    onChange={(e) =>
                      setTicketsMap((prev) => ({
                        ...prev,
                        [face]: Math.max(1, Number(e.target.value) || 1),
                      }))
                    }
                    className="mt-1 w-full bg-transparent font-mono text-sm font-bold text-white outline-none"
                  />
                </div>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2.5 text-sm font-black text-slate-950"
          >
            <Save className="h-4 w-4" />
            {savingSettings ? '儲存中⋯' : '儲存門市設定'}
          </button>

          <div className="border-t border-slate-800 pt-3">
            <button
              type="button"
              onClick={() => void handleResetDemo()}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-800/80 bg-red-950/40 py-2.5 text-xs font-bold text-red-300"
            >
              <RotateCcw className="h-4 w-4" />
              重置本機 Demo 測試資料
            </button>
          </div>
        </form>
      )}

      {/* Photo Lightbox Modal */}
      {viewingPhotos && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-3">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                日報表拍照存證（共 {viewingPhotos.length} 張）
              </h3>
              <button
                type="button"
                onClick={() => setViewingPhotos(null)}
                className="rounded-lg p-1 text-slate-400"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              {viewingPhotos.map((p, i) => (
                <div key={p.photoId} className="overflow-hidden rounded-xl border border-slate-800">
                  <img
                    src={p.dataUrl}
                    alt={`日報表 ${i + 1}`}
                    className="w-full object-contain"
                  />
                  <div className="bg-slate-950 px-2.5 py-1 text-[11px] text-slate-400">
                    照片 #{i + 1} · {Math.round(p.sizeBytes / 1024)} KB ·{' '}
                    {new Date(p.createdAt).toLocaleString('zh-TW', { hour12: false })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
