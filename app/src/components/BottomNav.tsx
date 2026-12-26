import { BarChart3, Calculator, Package, ShoppingCart } from 'lucide-react';

export type NavTab = 'pos' | 'inventory' | 'shift' | 'owner';

interface BottomNavProps {
  active: NavTab;
  onChange: (tab: NavTab) => void;
  cartCount: number;
  autoCreatedPackCount: number;
}

export function BottomNav({
  active,
  onChange,
  cartCount,
  autoCreatedPackCount,
}: BottomNavProps) {
  const tabs: Array<{
    id: NavTab;
    label: string;
    icon: typeof ShoppingCart;
    badge?: number;
  }> = [
    { id: 'pos', label: '收銀結帳', icon: ShoppingCart, badge: cartCount || undefined },
    {
      id: 'inventory',
      label: '進貨庫存',
      icon: Package,
      badge: autoCreatedPackCount || undefined,
    },
    { id: 'shift', label: '交班對帳', icon: Calculator },
    { id: 'owner', label: '報表設定', icon: BarChart3 },
  ];

  return (
    <nav className="fixed right-0 bottom-0 left-0 z-30 border-t border-slate-800 bg-slate-950/95 backdrop-blur">
      <div className="mx-auto grid max-w-xl grid-cols-4">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = active === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChange(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-bold transition ${
                isActive ? 'text-amber-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="relative">
                <Icon className="h-5 w-5" />
                {tab.badge ? (
                  <span className="absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-black text-slate-950">
                    {tab.badge > 99 ? '99+' : tab.badge}
                  </span>
                ) : null}
              </div>
              <span>{tab.label}</span>
              {isActive && (
                <span className="absolute top-0 right-4 left-4 h-0.5 rounded-full bg-amber-400" />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
