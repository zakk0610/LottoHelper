import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { localRepository } from '../data/localRepository';
import type { DataRepository, StoreSnapshot } from '../data/repository';
import { DEMO_OWNER_ID } from '../data/seed';
import type { CartEntry, Game, Pack, Shift, User } from '../data/types';

export type BannerType = 'ok' | 'warn' | 'dup';

export interface BannerMessage {
  id: number;
  text: string;
  type: BannerType;
}

const DEVICE_ID_KEY = 'lottohelper_device_id_v1';
const ACTIVE_USER_KEY = 'lottohelper_active_user_v1';
const VOICE_KEY = 'lottohelper_voice_v1';
const CART_KEY = 'lottohelper_cart_v1';

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const created = `dev-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return 'dev-local';
  }
}

function loadSavedCart(): CartEntry[] {
  try {
    const raw = localStorage.getItem(CART_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

interface AppContextValue {
  repo: DataRepository;
  snapshot: StoreSnapshot | null;
  loading: boolean;
  deviceId: string;
  currentUser: User | null;
  isOwner: boolean;
  openShift: Shift | null;
  gamesById: Map<string, Game>;
  gamesByCode: Map<string, Game>;
  packsById: Map<string, Pack>;
  usersById: Map<string, User>;
  voiceEnabled: boolean;
  toggleVoice: () => void;
  switchUser: (userId: string) => void;
  refresh: () => Promise<void>;
  banner: BannerMessage | null;
  showBanner: (text: string, type: BannerType, durationMs?: number) => void;
  // Cart (per-device persistent)
  cart: CartEntry[];
  setCart: React.Dispatch<React.SetStateAction<CartEntry[]>>;
  clearCart: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<StoreSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [deviceId] = useState(getOrCreateDeviceId);
  const [activeUserId, setActiveUserId] = useState<string>(() => {
    try {
      return localStorage.getItem(ACTIVE_USER_KEY) || DEMO_OWNER_ID;
    } catch {
      return DEMO_OWNER_ID;
    }
  });
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(VOICE_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [cart, setCart] = useState<CartEntry[]>(loadSavedCart);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    const data = await localRepository.getSnapshot();
    setSnapshot(data);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const unsub = localRepository.subscribe(() => {
      void refresh();
    });
    return unsub;
  }, [refresh]);

  useEffect(() => {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch {
      // ignore storage quota errors
    }
  }, [cart]);

  const toggleVoice = useCallback(() => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(VOICE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const switchUser = useCallback((userId: string) => {
    setActiveUserId(userId);
    try {
      localStorage.setItem(ACTIVE_USER_KEY, userId);
    } catch {
      // ignore
    }
  }, []);

  const showBanner = useCallback(
    (text: string, type: BannerType, durationMs = 2200) => {
      if (bannerTimerRef.current) {
        window.clearTimeout(bannerTimerRef.current);
      }
      setBanner({ id: Date.now(), text, type });
      bannerTimerRef.current = window.setTimeout(() => {
        setBanner(null);
      }, durationMs);
    },
    [],
  );

  const clearCart = useCallback(() => {
    setCart([]);
  }, []);

  const derived = useMemo(() => {
    const gamesById = new Map<string, Game>();
    const gamesByCode = new Map<string, Game>();
    const packsById = new Map<string, Pack>();
    const usersById = new Map<string, User>();

    if (snapshot) {
      for (const g of snapshot.games) {
        gamesById.set(g.gameId, g);
        gamesByCode.set(g.gameCode, g);
      }
      for (const p of snapshot.packs) {
        packsById.set(p.packId, p);
      }
      for (const u of snapshot.users) {
        usersById.set(u.userId, u);
      }
    }

    const currentUser =
      usersById.get(activeUserId) || snapshot?.users[0] || null;
    const isOwner = currentUser?.role === 'owner';
    const openShift =
      snapshot?.shifts.find((s) => s.status === 'open') || null;

    return {
      gamesById,
      gamesByCode,
      packsById,
      usersById,
      currentUser,
      isOwner,
      openShift,
    };
  }, [snapshot, activeUserId]);

  const value: AppContextValue = {
    repo: localRepository,
    snapshot,
    loading,
    deviceId,
    ...derived,
    voiceEnabled,
    toggleVoice,
    switchUser,
    refresh,
    banner,
    showBanner,
    cart,
    setCart,
    clearCart,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp 必須在 AppProvider 內使用');
  return ctx;
}
