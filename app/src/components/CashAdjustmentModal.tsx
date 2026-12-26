import { useState } from 'react';
import { X } from 'lucide-react';
import type { CashAdjustmentType } from '../data/types';
import { useApp } from '../stores/AppContext';

export const CASH_ADJ_TYPES: Array<{
  value: CashAdjustmentType;
  label: string;
  defaultSign: 1 | -1;
  allowToggleSign?: boolean;
  hint: string;
}> = [
  { value: 'float_in', label: '補零錢／存入', defaultSign: 1, hint: '現金放入抽屜（＋）' },
  { value: 'float_out', label: '存銀行／提領', defaultSign: -1, hint: '現金移出抽屜（－）' },
  { value: 'misc_expense', label: '門市雜支', defaultSign: -1, hint: '影印紙、茶水等支出（－）' },
  { value: 'sales_allowance', label: '銷貨折讓', defaultSign: -1, hint: '整本折扣或抹零（－）' },
  {
    value: 'other',
    label: '其他調整',
    defaultSign: -1,
    allowToggleSign: true,
    hint: '可自選正負號（必填備註）',
  },
];

export function getCashAdjLabel(type: CashAdjustmentType): string {
  return CASH_ADJ_TYPES.find((t) => t.value === type)?.label || type;
}

interface CashAdjustmentModalProps {
  open: boolean;
  onClose: () => void;
}

export function CashAdjustmentModal({ open, onClose }: CashAdjustmentModalProps) {
  const { repo, openShift, currentUser, showBanner } = useApp();
  const [adjType, setAdjType] = useState<CashAdjustmentType>('misc_expense');
  const [sign, setSign] = useState<1 | -1>(-1);
  const [amountStr, setAmountStr] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const selectedConfig = CASH_ADJ_TYPES.find((t) => t.value === adjType)!;

  const handleSelectType = (type: CashAdjustmentType) => {
    setAdjType(type);
    const cfg = CASH_ADJ_TYPES.find((t) => t.value === type)!;
    setSign(cfg.defaultSign);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openShift || !currentUser) {
      showBanner('目前無進行中班別，請先開班', 'warn');
      return;
    }
    const rawAmt = Math.abs(Math.round(Number(amountStr) || 0));
    if (rawAmt <= 0) {
      showBanner('請輸入大於 0 的金額', 'warn');
      return;
    }
    if (adjType === 'other' && !note.trim()) {
      showBanner('選擇「其他調整」時請填寫備註說明', 'warn');
      return;
    }

    try {
      setSaving(true);
      const signedAmount = rawAmt * sign;
      await repo.addCashAdjustment({
        shiftId: openShift.shiftId,
        adjType,
        amount: signedAmount,
        note: note.trim(),
        actorId: currentUser.userId,
      });
      showBanner(
        `✅ 已記錄${selectedConfig.label} ${signedAmount > 0 ? '+' : '-'}$${rawAmt.toLocaleString()}`,
        'ok',
      );
      setAmountStr('');
      setNote('');
      onClose();
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '記錄失敗', 'dup');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-3 sm:items-center">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-white">現金調整（＋／－）</h3>
            <p className="text-xs text-slate-400">
              計入本班應有現金，完整留存操作者與備註
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {CASH_ADJ_TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => handleSelectType(t.value)}
                className={`rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
                  adjType === t.value
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700 bg-slate-800/80 text-slate-300'
                } ${t.value === 'other' ? 'col-span-2' : ''}`}
              >
                <div>{t.label}</div>
                <div className="mt-0.5 text-[10px] font-normal text-slate-400">{t.hint}</div>
              </button>
            ))}
          </div>

          {selectedConfig.allowToggleSign && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSign(1)}
                className={`rounded-xl border py-2 text-xs font-bold ${
                  sign === 1
                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                    : 'border-slate-700 bg-slate-800 text-slate-400'
                }`}
              >
                ＋ 抽屜增加現金
              </button>
              <button
                type="button"
                onClick={() => setSign(-1)}
                className={`rounded-xl border py-2 text-xs font-bold ${
                  sign === -1
                    ? 'border-red-500 bg-red-500/20 text-red-300'
                    : 'border-slate-700 bg-slate-800 text-slate-400'
                }`}
              >
                － 抽屜減少現金
              </button>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">
              金額（元）
            </label>
            <div className="relative">
              <span
                className={`pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-base font-extrabold ${
                  sign > 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {sign > 0 ? '+$' : '-$'}
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder="輸入正整數金額"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pr-3 pl-10 font-mono text-base font-bold text-white outline-none focus:border-amber-400"
                autoFocus
              />
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {[100, 500, 1000, 5000, 10000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmountStr(String(preset))}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-300"
                >
                  ${preset.toLocaleString()}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">
              備註說明{adjType === 'other' ? '（必填）' : '（選填）'}
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：換百元零錢、買熱感紙、熟客整本折讓"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-amber-400"
            />
          </div>

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-sm font-bold text-slate-200"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-[2] rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50"
            >
              {saving ? '儲存中⋯' : '確認入帳'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
