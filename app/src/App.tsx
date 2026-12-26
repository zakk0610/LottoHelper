import { useState } from 'react';
import { Crown, User as UserIcon } from 'lucide-react';
import { BottomNav, type NavTab } from './components/BottomNav';
import { InventoryPage } from './pages/InventoryPage';
import { OwnerReportPage } from './pages/OwnerReportPage';
import { PosPage } from './pages/PosPage';
import { ShiftPage } from './pages/ShiftPage';
import { AppProvider, useApp } from './stores/AppContext';

function AppShell() {
  const {
    snapshot,
    loading,
    currentUser,
    isOwner,
    openShift,
    switchUser,
    banner,
    cart,
  } = useApp();

  const [activeTab, setActiveTab] = useState<NavTab>('pos');

  if (loading || !snapshot) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        載入 LottoHelper 資料庫中⋯⋯
      </div>
    );
  }

  const cartCount = cart.reduce((sum, c) => sum + c.ticketCount, 0);
  const autoCreatedPackCount = isOwner
    ? snapshot.packs.filter((p) => p.isAutoCreated).length
    : 0;

  const toggleDemoRole = () => {
    const other = snapshot.users.find((u) => u.userId !== currentUser?.userId);
    if (other) switchUser(other.userId);
  };

  return (
    <div className="min-h-screen bg-slate-950 pb-24 text-slate-50">
      {/* Top Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-2 px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-base font-black tracking-tight text-white">
                Lotto<span className="text-amber-400">Helper</span>
              </span>
              <span className="rounded-full border border-sky-700/60 bg-sky-950/80 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                本機 Demo
              </span>
            </div>
            <div className="truncate text-[11px] text-slate-400">
              {snapshot.store.name} ·{' '}
              <span className={openShift ? 'text-emerald-400' : 'text-red-400'}>
                {openShift ? '班別進行中' : '未開班'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleDemoRole}
            title="點擊切換老闆／店員視角測試權限"
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition active:scale-95 ${
              isOwner
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                : 'border-slate-700 bg-slate-800 text-slate-200'
            }`}
          >
            {isOwner ? (
              <Crown className="h-3.5 w-3.5 text-amber-400" />
            ) : (
              <UserIcon className="h-3.5 w-3.5 text-slate-400" />
            )}
            <span>{currentUser?.name || '切換角色'}</span>
          </button>
        </div>
      </header>

      {/* Floating Scan / Status Banner */}
      {banner && (
        <div
          key={banner.id}
          className={`pointer-events-none fixed top-16 left-1/2 z-50 w-[calc(100%-24px)] max-w-lg -translate-x-1/2 rounded-xl px-3.5 py-2.5 text-center text-sm font-bold shadow-2xl ${
            banner.type === 'ok'
              ? 'bg-emerald-600/95 text-white'
              : banner.type === 'dup'
                ? 'bg-red-600/95 text-white'
                : 'bg-amber-600/95 text-white'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-xl px-3 pt-3">
        {activeTab === 'pos' && <PosPage />}
        {activeTab === 'inventory' && <InventoryPage />}
        {activeTab === 'shift' && <ShiftPage />}
        {activeTab === 'owner' && <OwnerReportPage />}
      </main>

      {/* Bottom 4-Tab Bar */}
      <BottomNav
        active={activeTab}
        onChange={setActiveTab}
        cartCount={cartCount}
        autoCreatedPackCount={autoCreatedPackCount}
      />
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}

export default App;
