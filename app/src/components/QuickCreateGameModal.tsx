import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { Game } from '../data/types';
import {
  getDefaultTicketsPerPack,
  STANDARD_FACE_VALUES,
} from '../lib/calculations/cost';
import { useApp } from '../stores/AppContext';

interface QuickCreateGameModalProps {
  open: boolean;
  gameCode: string;
  sampleFormatted?: string;
  onClose: () => void;
  onCreated: (game: Game) => void;
}

export function QuickCreateGameModal({
  open,
  gameCode,
  sampleFormatted,
  onClose,
  onCreated,
}: QuickCreateGameModalProps) {
  const { repo, snapshot, currentUser, isOwner, showBanner } = useApp();
  const [name, setName] = useState('');
  const [faceValue, setFaceValue] = useState<number>(200);
  const [ticketsPerPack, setTicketsPerPack] = useState<number>(100);
  const [ticketNoStart, setTicketNoStart] = useState<0 | 1>(1);
  const [defaultCostRate, setDefaultCostRate] = useState<number>(92);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !snapshot) return;
    setName('');
    setFaceValue(200);
    setTicketsPerPack(
      getDefaultTicketsPerPack(200, snapshot.store.defaultTicketsByFaceValue),
    );
    setTicketNoStart(snapshot.store.defaultTicketNoStart);
    setDefaultCostRate(snapshot.store.defaultCostRate);
  }, [open, gameCode, snapshot]);

  if (!open || !snapshot) return null;

  const handleSelectFace = (val: number) => {
    setFaceValue(val);
    setTicketsPerPack(
      getDefaultTicketsPerPack(val, snapshot.store.defaultTicketsByFaceValue),
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    try {
      setSaving(true);
      const created = await repo.createOrUpdateGame(
        {
          gameCode,
          name: name.trim() || `新款 ${gameCode}`,
          faceValue,
          ticketsPerPack,
          ticketNoStart,
          defaultCostRate: isOwner ? defaultCostRate : snapshot.store.defaultCostRate,
        },
        currentUser.userId,
      );
      showBanner(`✅ 已建檔款式：${created.name} ($${created.faceValue})`, 'ok');
      onCreated(created);
    } catch (err) {
      showBanner(err instanceof Error ? err.message : '建檔失敗', 'dup');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-3 sm:items-center">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl">
        <div className="mb-2 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-white">3 秒快建新款式</h3>
            <p className="text-xs text-slate-400">
              遊戲編號 <span className="font-mono font-bold text-amber-400">{gameCode}</span>
              {sampleFormatted && (
                <span className="ml-2 font-mono text-slate-500">{sampleFormatted}</span>
              )}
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

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-3 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">
              品名（選填，留空自動帶入款式編號）
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：2000萬超級紅包、金馬報喜"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-amber-400"
              autoFocus
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">
              選擇面額（自動帶入該面額預設每本張數）
            </label>
            <div className="grid grid-cols-3 gap-2">
              {STANDARD_FACE_VALUES.map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => handleSelectFace(val)}
                  className={`rounded-xl border py-2.5 text-sm font-extrabold transition ${
                    faceValue === val
                      ? 'border-amber-400 bg-amber-500 text-slate-950'
                      : 'border-slate-700 bg-slate-800 text-slate-100'
                  }`}
                >
                  ${val.toLocaleString()}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                每本張數
              </label>
              <input
                type="number"
                min={1}
                value={ticketsPerPack}
                onChange={(e) => setTicketsPerPack(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold text-white outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                起始張號
              </label>
              <select
                value={ticketNoStart}
                onChange={(e) => setTicketNoStart(Number(e.target.value) === 0 ? 0 : 1)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold text-white outline-none focus:border-amber-400"
              >
                <option value={1}>001 起（001～{String(ticketsPerPack).padStart(3, '0')}）</option>
                <option value={0}>000 起（000～{String(ticketsPerPack - 1).padStart(3, '0')}）</option>
              </select>
            </div>
          </div>

          {isOwner && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                款式預設進貨成本率（%，入庫仍可逐本微調）
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={100}
                  value={defaultCostRate}
                  onChange={(e) => setDefaultCostRate(Number(e.target.value) || 0)}
                  className="w-28 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold text-amber-300 outline-none focus:border-amber-400"
                />
                <span className="text-xs text-slate-400">
                  %（整本預設 ${Math.round((faceValue * ticketsPerPack * defaultCostRate) / 100).toLocaleString()}）
                </span>
              </div>
            </div>
          )}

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
              className="flex-[2] rounded-xl bg-emerald-500 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50"
            >
              {saving ? '儲存中⋯' : '儲存並繼續'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
