import { calcCheckoutSummary } from '../lib/calculations/checkout';
import { calcPackCostFromRate, calcRateFromPackCost, round2 } from '../lib/calculations/cost';
import { calcShiftReconciliation } from '../lib/calculations/shift';
import type { FullBackupPayload } from '../lib/export/exporters';
import type {
  CheckoutConflictError,
  CheckoutInput,
  CloseShiftInput,
  CreateGameInput,
  DataRepository,
  ReceivePackInput,
  StoreSnapshot,
  UpdatePackCostInput,
} from './repository';
import { createInitialSeedData, DEMO_STORE_ID } from './seed';
import type {
  AuditLog,
  CashAdjustment,
  CashAdjustmentType,
  Game,
  Pack,
  PackStatus,
  SaleItem,
  Shift,
  Store,
  StoredPhoto,
  Transaction,
} from './types';

const DB_NAME = 'lottohelper_db_v1';
const DB_VERSION = 1;
const STATE_STORE = 'state';
const PHOTO_STORE = 'photos';
const SNAPSHOT_KEY = 'snapshot';
const SYNC_CHANNEL = 'lottohelper_sync_v1';

export function isCheckoutConflictError(err: unknown): err is CheckoutConflictError {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === 'DUPLICATE_SOLD_BARCODE'
  );
}

function genUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function openDatabase(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STATE_STORE)) {
        db.createObjectStore(STATE_STORE);
      }
      if (!db.objectStoreNames.contains(PHOTO_STORE)) {
        db.createObjectStore(PHOTO_STORE, { keyPath: 'photoId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('開啟本機資料庫失敗'));
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB 請求失敗'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB 交易失敗'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB 交易已中止'));
  });
}

function createEmptySeedSnapshot(): StoreSnapshot {
  const { store, users, games, initialShift } = createInitialSeedData();
  return {
    store,
    users,
    games,
    packs: [],
    shifts: [initialShift],
    transactions: [],
    saleItems: [],
    cashAdjustments: [],
    auditLogs: [],
  };
}

function recomputePackStats(snapshot: StoreSnapshot, packId: string): void {
  const pack = snapshot.packs.find((p) => p.packId === packId);
  if (!pack) return;
  const soldCount = snapshot.saleItems.filter(
    (s) => s.packId === packId && s.status === 'sold',
  ).length;
  pack.soldTickets = soldCount;
  if (pack.status !== 'returned') {
    pack.status = soldCount >= pack.totalTickets ? 'sold_out' : 'in_stock';
  }
}

function recomputeOpenShiftLiveTotals(snapshot: StoreSnapshot, shiftId: string): void {
  const shift = snapshot.shifts.find((s) => s.shiftId === shiftId);
  if (!shift || shift.status !== 'open') return;
  const shiftTxIds = new Set(
    snapshot.transactions.filter((t) => t.shiftId === shiftId).map((t) => t.txId),
  );
  const scratchSalesTotal = snapshot.saleItems
    .filter((s) => s.status === 'sold' && shiftTxIds.has(s.txId))
    .reduce((sum, s) => sum + s.faceValue, 0);
  const cashAdjNet = snapshot.cashAdjustments
    .filter((a) => a.shiftId === shiftId)
    .reduce((sum, a) => sum + a.amount, 0);

  shift.scratchSalesTotal = scratchSalesTotal;
  shift.cashAdjNet = cashAdjNet;
  const recon = calcShiftReconciliation({
    openingFloat: shift.openingFloat,
    terminalLottoSales: shift.terminalLottoSales,
    terminalLottoPayout: shift.terminalLottoPayout,
    terminalScratchPayout: shift.terminalScratchPayout,
    terminalSportsSales: shift.terminalSportsSales,
    terminalSportsPayout: shift.terminalSportsPayout,
    scratchSalesTotal,
    cashAdjNet,
  });
  shift.terminalSportsNet = recon.terminalSportsNet;
  shift.expectedCash = recon.expectedCash;
}

function appendAudit(
  snapshot: StoreSnapshot,
  entry: Omit<AuditLog, 'logId' | 'storeId' | 'createdAt'>,
): void {
  snapshot.auditLogs.unshift({
    logId: genUuid(),
    storeId: snapshot.store.storeId,
    createdAt: new Date().toISOString(),
    ...entry,
  });
}

export class LocalRepository implements DataRepository {
  private dbName: string;
  private db: IDBDatabase | null = null;
  private listeners = new Set<() => void>();
  private channel: BroadcastChannel | null = null;

  constructor(dbName = DB_NAME) {
    this.dbName = dbName;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(SYNC_CHANNEL);
        this.channel.onmessage = () => {
          this.notifyLocalListeners();
        };
      } catch {
        this.channel = null;
      }
    }
  }

  private async getDb(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = await openDatabase(this.dbName);
    }
    return this.db;
  }

  private notifyLocalListeners(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore subscriber errors
      }
    }
  }

  private broadcastChange(): void {
    this.notifyLocalListeners();
    try {
      this.channel?.postMessage({ ts: Date.now() });
    } catch {
      // ignore
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async init(): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STATE_STORE, 'readwrite');
    const store = tx.objectStore(STATE_STORE);
    const existing = await reqToPromise<StoreSnapshot | undefined>(store.get(SNAPSHOT_KEY));
    if (!existing) {
      store.put(createEmptySeedSnapshot(), SNAPSHOT_KEY);
    }
    await txDone(tx);
  }

  async getSnapshot(): Promise<StoreSnapshot> {
    await this.init();
    const db = await this.getDb();
    const tx = db.transaction(STATE_STORE, 'readonly');
    const snapshot = await reqToPromise<StoreSnapshot>(
      tx.objectStore(STATE_STORE).get(SNAPSHOT_KEY),
    );
    await txDone(tx);
    return structuredClone(snapshot);
  }

  /**
   * 原子讀寫封裝：在單一 IndexedDB readwrite 交易內讀取最新快照、執行修改並寫回，
   * 確保多分頁同時寫入時不會遺失更新，並嚴格執行部分唯一約束。
   */
  private async mutate<T>(mutator: (snapshot: StoreSnapshot) => T): Promise<T> {
    await this.init();
    const db = await this.getDb();
    const tx = db.transaction(STATE_STORE, 'readwrite');
    const os = tx.objectStore(STATE_STORE);
    const current = await reqToPromise<StoreSnapshot>(os.get(SNAPSHOT_KEY));
    const draft = structuredClone(current);
    let result: T;
    try {
      result = mutator(draft);
    } catch (err) {
      tx.abort();
      throw err;
    }
    os.put(draft, SNAPSHOT_KEY);
    await txDone(tx);
    this.broadcastChange();
    return result;
  }

  async updateStoreSettings(
    patch: Partial<
      Pick<
        Store,
        | 'name'
        | 'defaultOpeningFloat'
        | 'defaultCostRate'
        | 'defaultTicketNoStart'
        | 'defaultTicketsByFaceValue'
      >
    >,
    actorId: string,
  ): Promise<Store> {
    return this.mutate((snap) => {
      snap.store = {
        ...snap.store,
        ...patch,
        defaultTicketsByFaceValue: patch.defaultTicketsByFaceValue
          ? { ...snap.store.defaultTicketsByFaceValue, ...patch.defaultTicketsByFaceValue }
          : snap.store.defaultTicketsByFaceValue,
      };
      appendAudit(snap, {
        actorId,
        action: 'update_store_settings',
        targetType: 'store',
        targetId: snap.store.storeId,
        payload: patch as Record<string, unknown>,
      });
      return structuredClone(snap.store);
    });
  }

  async createOrUpdateGame(input: CreateGameInput, actorId: string): Promise<Game> {
    const code = input.gameCode.trim();
    if (!/^\d{4}$/.test(code)) {
      throw new Error('遊戲編號必須為 4 碼純數字');
    }
    if (!input.name.trim()) {
      throw new Error('請輸入款式名稱');
    }
    return this.mutate((snap) => {
      const existing = snap.games.find((g) => g.gameCode === code);
      if (existing) {
        existing.name = input.name.trim();
        existing.faceValue = Math.round(input.faceValue);
        existing.ticketsPerPack = Math.max(1, Math.round(input.ticketsPerPack));
        existing.ticketNoStart = input.ticketNoStart;
        existing.defaultCostRate = round2(input.defaultCostRate);
        appendAudit(snap, {
          actorId,
          action: 'update_game',
          targetType: 'game',
          targetId: existing.gameId,
          payload: { ...input },
        });
        return structuredClone(existing);
      }

      const game: Game = {
        gameId: genUuid(),
        storeId: snap.store.storeId,
        gameCode: code,
        name: input.name.trim(),
        faceValue: Math.round(input.faceValue),
        ticketsPerPack: Math.max(1, Math.round(input.ticketsPerPack)),
        ticketNoStart: input.ticketNoStart,
        defaultCostRate: round2(input.defaultCostRate),
        createdAt: new Date().toISOString(),
      };
      snap.games.push(game);
      appendAudit(snap, {
        actorId,
        action: 'create_game',
        targetType: 'game',
        targetId: game.gameId,
        payload: { ...input },
      });
      return structuredClone(game);
    });
  }

  async receivePack(input: ReceivePackInput): Promise<Pack> {
    const bookNo = input.bookNo.trim().padStart(6, '0');
    return this.mutate((snap) => {
      const game = snap.games.find((g) => g.gameId === input.gameId);
      if (!game) throw new Error('找不到對應的遊戲款式');

      const dup = snap.packs.find(
        (p) => p.gameId === input.gameId && p.bookNo === bookNo,
      );
      if (dup) {
        throw new Error(`本號 ${bookNo} 已於庫存中，請勿重複入庫點帳`);
      }

      const totalTickets = Math.max(1, Math.round(input.totalTickets));
      const packCost = round2(input.packCost);
      const { costRate, unitCost } = calcRateFromPackCost(
        game.faceValue,
        totalTickets,
        packCost,
      );

      const pack: Pack = {
        packId: genUuid(),
        storeId: snap.store.storeId,
        gameId: game.gameId,
        edition: (input.edition || '1').slice(0, 1),
        reservedDigit: (input.reservedDigit || '0').slice(0, 1),
        bookNo,
        totalTickets,
        soldTickets: 0,
        costRate: round2(input.costRate || costRate),
        packCost,
        unitCost,
        isAutoCreated: false,
        receivedBy: input.receivedBy,
        receivedAt: new Date().toISOString(),
        status: 'in_stock',
      };

      snap.packs.unshift(pack);
      appendAudit(snap, {
        actorId: input.receivedBy,
        action: 'receive_pack',
        targetType: 'pack',
        targetId: pack.packId,
        payload: {
          gameCode: game.gameCode,
          bookNo,
          totalTickets,
          costRate: pack.costRate,
          packCost: pack.packCost,
        },
      });
      return structuredClone(pack);
    });
  }

  async updatePackCost(input: UpdatePackCostInput): Promise<Pack> {
    return this.mutate((snap) => {
      const pack = snap.packs.find((p) => p.packId === input.packId);
      if (!pack) throw new Error('找不到此本庫存紀錄');
      const game = snap.games.find((g) => g.gameId === pack.gameId);
      if (!game) throw new Error('找不到對應遊戲款式');

      const prevCost = pack.packCost;
      const prevRate = pack.costRate;
      const packCost = round2(Math.max(0, input.packCost));
      const unitCost = round2(packCost / pack.totalTickets);
      const { costRate: derivedRate } = calcRateFromPackCost(
        game.faceValue,
        pack.totalTickets,
        packCost,
      );

      pack.costRate = round2(input.costRate >= 0 ? input.costRate : derivedRate);
      pack.packCost = packCost;
      pack.unitCost = unitCost;
      pack.isAutoCreated = false;

      let updatedSoldCount = 0;
      if (input.syncSoldItems) {
        for (const item of snap.saleItems) {
          if (item.packId === pack.packId) {
            item.unitCost = unitCost;
            updatedSoldCount += 1;
          }
        }
      }

      appendAudit(snap, {
        actorId: input.actorId,
        action: 'update_pack_cost',
        targetType: 'pack',
        targetId: pack.packId,
        reason: input.reason || '調整單本進貨成本',
        payload: {
          bookNo: pack.bookNo,
          prevRate,
          newRate: pack.costRate,
          prevCost,
          newCost: pack.packCost,
          syncSoldItems: input.syncSoldItems,
          updatedSoldCount,
        },
      });
      return structuredClone(pack);
    });
  }

  async updatePackStatus(
    packId: string,
    status: PackStatus,
    actorId: string,
    reason?: string,
  ): Promise<Pack> {
    return this.mutate((snap) => {
      const pack = snap.packs.find((p) => p.packId === packId);
      if (!pack) throw new Error('找不到此本庫存紀錄');
      const prevStatus = pack.status;
      pack.status = status;
      if (status !== 'returned') {
        recomputePackStats(snap, packId);
      }
      appendAudit(snap, {
        actorId,
        action: 'update_pack_status',
        targetType: 'pack',
        targetId: pack.packId,
        reason: reason || `變更狀態為 ${status}`,
        payload: { bookNo: pack.bookNo, prevStatus, newStatus: pack.status },
      });
      return structuredClone(pack);
    });
  }

  async findSoldItemByBarcode(barcodeRaw: string): Promise<SaleItem | undefined> {
    const clean = barcodeRaw.replace(/[\s-]/g, '');
    const snap = await this.getSnapshot();
    return snap.saleItems.find((s) => s.barcodeRaw === clean && s.status === 'sold');
  }

  async checkout(
    input: CheckoutInput,
  ): Promise<{ transaction: Transaction; items: SaleItem[] }> {
    if (!input.items.length) {
      throw new Error('購物車內尚無刮刮樂票券');
    }

    return this.mutate((snap) => {
      const shift = snap.shifts.find((s) => s.shiftId === input.shiftId);
      if (!shift || shift.status !== 'open') {
        throw new Error('目前班別已鎖帳或不存在，請先開新班再結帳');
      }

      // 1. 檢查本次購物車內部有無重複條碼 + 檢查資料庫現有 sold 部分唯一索引
      const seenInBatch = new Set<string>();
      const conflicts: CheckoutConflictError['conflicts'] = [];
      const soldByBarcode = new Map<string, SaleItem>();
      for (const s of snap.saleItems) {
        if (s.status === 'sold') {
          soldByBarcode.set(s.barcodeRaw, s);
        }
      }

      for (const item of input.items) {
        if (seenInBatch.has(item.barcodeRaw)) {
          conflicts.push({
            barcodeRaw: item.barcodeRaw,
            barcodeFormatted: item.barcodeFormatted,
            soldAt: new Date().toISOString(),
            txId: 'in_cart_duplicate',
          });
          continue;
        }
        seenInBatch.add(item.barcodeRaw);
        const existingSold = soldByBarcode.get(item.barcodeRaw);
        if (existingSold) {
          conflicts.push({
            barcodeRaw: existingSold.barcodeRaw,
            barcodeFormatted: existingSold.barcodeFormatted,
            soldAt: existingSold.createdAt,
            txId: existingSold.txId,
          });
        }
      }

      if (conflicts.length > 0) {
        const err: CheckoutConflictError = {
          code: 'DUPLICATE_SOLD_BARCODE',
          conflicts,
        };
        throw err;
      }

      // 2. 確保對應的本檔（packs）都存在；未入庫則自動補建並標記 isAutoCreated
      const now = new Date().toISOString();
      const txId = genUuid();
      const createdItems: SaleItem[] = [];
      const touchedPackIds = new Set<string>();
      let scratchSales = 0;

      for (const item of input.items) {
        const game = snap.games.find((g) => g.gameId === item.gameId);
        if (!game) throw new Error(`找不到遊戲款式（ID: ${item.gameId}）`);

        let pack = snap.packs.find(
          (p) => p.gameId === game.gameId && p.bookNo === item.bookNo,
        );
        if (!pack) {
          const { packCost, unitCost } = calcPackCostFromRate(
            game.faceValue,
            game.ticketsPerPack,
            game.defaultCostRate,
          );
          pack = {
            packId: genUuid(),
            storeId: snap.store.storeId,
            gameId: game.gameId,
            edition: item.edition || '1',
            reservedDigit: item.reservedDigit || '0',
            bookNo: item.bookNo,
            totalTickets: game.ticketsPerPack,
            soldTickets: 0,
            costRate: game.defaultCostRate,
            packCost,
            unitCost,
            isAutoCreated: true,
            receivedBy: input.cashierId,
            receivedAt: now,
            status: 'in_stock',
          };
          snap.packs.unshift(pack);
          appendAudit(snap, {
            actorId: input.cashierId,
            action: 'auto_create_pack',
            targetType: 'pack',
            targetId: pack.packId,
            reason: '未先掃進貨即於櫃檯結帳，系統自動補建本檔',
            payload: { gameCode: game.gameCode, bookNo: item.bookNo, costRate: pack.costRate },
          });
        }

        const saleItem: SaleItem = {
          saleItemId: genUuid(),
          storeId: snap.store.storeId,
          txId,
          packId: pack.packId,
          gameId: game.gameId,
          barcodeRaw: item.barcodeRaw,
          barcodeFormatted: item.barcodeFormatted,
          bookNo: item.bookNo,
          ticketNo: item.ticketNo,
          faceValue: game.faceValue,
          unitCost: pack.unitCost,
          soldVia: item.soldVia,
          status: 'sold',
          createdAt: now,
        };
        createdItems.push(saleItem);
        scratchSales += game.faceValue;
        touchedPackIds.add(pack.packId);
      }

      const calc = calcCheckoutSummary({
        scratchSales,
        helperTerminalSales: input.helperTerminalSales,
        helperTerminalPrize: input.helperTerminalPrize,
      });

      const transaction: Transaction = {
        txId,
        storeId: snap.store.storeId,
        shiftId: shift.shiftId,
        deviceId: input.deviceId,
        cashierId: input.cashierId,
        scratchSales,
        originalScratchSales: scratchSales,
        helperTerminalSales: calc.helperTerminalSales,
        helperTerminalPrize: calc.helperTerminalPrize,
        helperNetCollect: calc.helperNetCollect,
        status: 'completed',
        createdAt: now,
      };

      snap.transactions.unshift(transaction);
      snap.saleItems.unshift(...createdItems);

      for (const packId of touchedPackIds) {
        recomputePackStats(snap, packId);
      }
      recomputeOpenShiftLiveTotals(snap, shift.shiftId);

      return {
        transaction: structuredClone(transaction),
        items: structuredClone(createdItems),
      };
    });
  }

  async voidSaleItems(params: {
    saleItemIds: string[];
    reason: string;
    actorId: string;
    allowLockedShift?: boolean;
  }): Promise<{ voidedCount: number; refundedAmount: number }> {
    const reason = params.reason.trim();
    if (!reason) {
      throw new Error('作廢必須填寫原因');
    }
    if (!params.saleItemIds.length) {
      throw new Error('請至少選擇一張要作廢的票券');
    }

    return this.mutate((snap) => {
      const targetIdSet = new Set(params.saleItemIds);
      const targets = snap.saleItems.filter(
        (s) => targetIdSet.has(s.saleItemId) && s.status === 'sold',
      );
      if (targets.length === 0) {
        throw new Error('找不到可作廢的已售票券（可能已作廢）');
      }

      const touchedTxIds = new Set<string>();
      const touchedPackIds = new Set<string>();
      const touchedShiftIds = new Set<string>();

      for (const item of targets) {
        const tx = snap.transactions.find((t) => t.txId === item.txId);
        if (tx) {
          const shift = snap.shifts.find((sh) => sh.shiftId === tx.shiftId);
          if (shift && shift.status === 'locked' && !params.allowLockedShift) {
            throw new Error('該筆交易屬於已鎖定班別，需由老闆先解鎖班別才能作廢');
          }
          touchedTxIds.add(tx.txId);
          touchedShiftIds.add(tx.shiftId);
        }
        touchedPackIds.add(item.packId);
      }

      const now = new Date().toISOString();
      let refundedAmount = 0;

      for (const item of targets) {
        item.status = 'voided';
        item.voidReason = reason;
        item.voidedBy = params.actorId;
        item.voidedAt = now;
        refundedAmount += item.faceValue;
      }

      for (const txId of touchedTxIds) {
        const tx = snap.transactions.find((t) => t.txId === txId);
        if (!tx) continue;
        const txItems = snap.saleItems.filter((s) => s.txId === txId);
        const activeItems = txItems.filter((s) => s.status === 'sold');
        tx.scratchSales = activeItems.reduce((sum, s) => sum + s.faceValue, 0);
        if (activeItems.length === 0) {
          tx.status = 'voided';
        } else if (activeItems.length < txItems.length) {
          tx.status = 'partially_voided';
        } else {
          tx.status = 'completed';
        }
      }

      for (const packId of touchedPackIds) {
        recomputePackStats(snap, packId);
      }
      for (const shiftId of touchedShiftIds) {
        recomputeOpenShiftLiveTotals(snap, shiftId);
      }

      appendAudit(snap, {
        actorId: params.actorId,
        action: 'void_sale_items',
        targetType: 'sale_item',
        targetId: targets[0].txId,
        reason,
        payload: {
          voidedCount: targets.length,
          refundedAmount,
          barcodes: targets.map((t) => t.barcodeFormatted),
        },
      });

      return { voidedCount: targets.length, refundedAmount };
    });
  }

  async addCashAdjustment(input: {
    shiftId: string;
    adjType: CashAdjustmentType;
    amount: number;
    note: string;
    actorId: string;
  }): Promise<CashAdjustment> {
    const amount = Math.round(input.amount);
    if (amount === 0 || Number.isNaN(amount)) {
      throw new Error('現金調整金額不可為 0');
    }

    return this.mutate((snap) => {
      const shift = snap.shifts.find((s) => s.shiftId === input.shiftId);
      if (!shift || shift.status !== 'open') {
        throw new Error('找不到進行中的班別，無法記錄現金調整');
      }

      const adj: CashAdjustment = {
        adjId: genUuid(),
        storeId: snap.store.storeId,
        shiftId: shift.shiftId,
        adjType: input.adjType,
        amount,
        note: input.note.trim(),
        actorId: input.actorId,
        createdAt: new Date().toISOString(),
      };
      snap.cashAdjustments.unshift(adj);
      recomputeOpenShiftLiveTotals(snap, shift.shiftId);

      appendAudit(snap, {
        actorId: input.actorId,
        action: 'add_cash_adjustment',
        targetType: 'cash_adjustment',
        targetId: adj.adjId,
        reason: adj.note || adj.adjType,
        payload: { adjType: adj.adjType, amount: adj.amount },
      });

      return structuredClone(adj);
    });
  }

  async openShift(params: { openingFloat: number; openedBy: string }): Promise<Shift> {
    return this.mutate((snap) => {
      const existingOpen = snap.shifts.find((s) => s.status === 'open');
      if (existingOpen) {
        throw new Error('目前已有進行中的班別，請先完成交班鎖帳再開啟下一班');
      }

      const openingFloat = Math.max(0, Math.round(params.openingFloat));
      const shift: Shift = {
        shiftId: genUuid(),
        storeId: snap.store.storeId,
        openedBy: params.openedBy,
        openedAt: new Date().toISOString(),
        openingFloat,
        terminalLottoSales: 0,
        terminalLottoPayout: 0,
        terminalScratchPayout: 0,
        terminalSportsSales: 0,
        terminalSportsPayout: 0,
        terminalSportsNet: 0,
        scratchSalesTotal: 0,
        cashAdjNet: 0,
        expectedCash: openingFloat,
        reportPhotoIds: [],
        note: '',
        status: 'open',
      };
      snap.shifts.unshift(shift);
      appendAudit(snap, {
        actorId: params.openedBy,
        action: 'open_shift',
        targetType: 'shift',
        targetId: shift.shiftId,
        payload: { openingFloat },
      });
      return structuredClone(shift);
    });
  }

  async closeShift(
    input: CloseShiftInput,
  ): Promise<{ closedShift: Shift; nextShift?: Shift }> {
    return this.mutate((snap) => {
      const shift = snap.shifts.find((s) => s.shiftId === input.shiftId);
      if (!shift || shift.status !== 'open') {
        throw new Error('此班別不存在或已經鎖帳');
      }

      const shiftTxIds = new Set(
        snap.transactions.filter((t) => t.shiftId === shift.shiftId).map((t) => t.txId),
      );
      const scratchSalesTotal = snap.saleItems
        .filter((s) => s.status === 'sold' && shiftTxIds.has(s.txId))
        .reduce((sum, s) => sum + s.faceValue, 0);
      const cashAdjNet = snap.cashAdjustments
        .filter((a) => a.shiftId === shift.shiftId)
        .reduce((sum, a) => sum + a.amount, 0);

      const recon = calcShiftReconciliation({
        openingFloat: shift.openingFloat,
        terminalLottoSales: input.terminalLottoSales,
        terminalLottoPayout: input.terminalLottoPayout,
        terminalScratchPayout: input.terminalScratchPayout,
        terminalSportsSales: input.terminalSportsSales,
        terminalSportsPayout: input.terminalSportsPayout,
        scratchSalesTotal,
        cashAdjNet,
        actualCash: input.actualCash,
      });

      const now = new Date().toISOString();
      shift.terminalLottoSales = Math.round(input.terminalLottoSales || 0);
      shift.terminalLottoPayout = Math.round(input.terminalLottoPayout || 0);
      shift.terminalScratchPayout = Math.round(input.terminalScratchPayout || 0);
      shift.terminalSportsSales = Math.round(input.terminalSportsSales || 0);
      shift.terminalSportsPayout = Math.round(input.terminalSportsPayout || 0);
      shift.terminalSportsNet = recon.terminalSportsNet;
      shift.scratchSalesTotal = scratchSalesTotal;
      shift.cashAdjNet = cashAdjNet;
      shift.expectedCash = recon.expectedCash;
      shift.actualCash = recon.actualCash ?? 0;
      shift.cashDiff = recon.cashDiff ?? 0;
      shift.reportPhotoIds = [...input.reportPhotoIds];
      shift.note = input.note.trim();
      shift.closedBy = input.closedBy;
      shift.closedAt = now;
      shift.status = 'locked';

      appendAudit(snap, {
        actorId: input.closedBy,
        action: 'lock_shift',
        targetType: 'shift',
        targetId: shift.shiftId,
        reason: shift.note || '交班鎖帳',
        payload: {
          expectedCash: shift.expectedCash,
          actualCash: shift.actualCash,
          cashDiff: shift.cashDiff,
          photoCount: shift.reportPhotoIds.length,
        },
      });

      let nextShift: Shift | undefined;
      if (input.openNextShift) {
        const nextFloat = Math.max(
          0,
          Math.round(input.nextOpeningFloat ?? snap.store.defaultOpeningFloat),
        );
        nextShift = {
          shiftId: genUuid(),
          storeId: snap.store.storeId,
          openedBy: input.closedBy,
          openedAt: now,
          openingFloat: nextFloat,
          terminalLottoSales: 0,
          terminalLottoPayout: 0,
          terminalScratchPayout: 0,
          terminalSportsSales: 0,
          terminalSportsPayout: 0,
          terminalSportsNet: 0,
          scratchSalesTotal: 0,
          cashAdjNet: 0,
          expectedCash: nextFloat,
          reportPhotoIds: [],
          note: '',
          status: 'open',
        };
        snap.shifts.unshift(nextShift);
      }

      return {
        closedShift: structuredClone(shift),
        nextShift: nextShift ? structuredClone(nextShift) : undefined,
      };
    });
  }

  async unlockShift(params: {
    shiftId: string;
    actorId: string;
    reason: string;
  }): Promise<Shift> {
    if (!params.reason.trim()) {
      throw new Error('解鎖班別必須填寫原因');
    }
    return this.mutate((snap) => {
      const otherOpen = snap.shifts.find(
        (s) => s.status === 'open' && s.shiftId !== params.shiftId,
      );
      if (otherOpen) {
        throw new Error('請先結束目前的進行中班別，再解鎖歷史班別');
      }
      const shift = snap.shifts.find((s) => s.shiftId === params.shiftId);
      if (!shift) throw new Error('找不到該筆班別');
      shift.status = 'open';
      recomputeOpenShiftLiveTotals(snap, shift.shiftId);
      appendAudit(snap, {
        actorId: params.actorId,
        action: 'unlock_shift',
        targetType: 'shift',
        targetId: shift.shiftId,
        reason: params.reason.trim(),
        payload: {},
      });
      return structuredClone(shift);
    });
  }

  async savePhoto(params: {
    shiftId: string;
    dataUrl: string;
    sizeBytes: number;
  }): Promise<StoredPhoto> {
    await this.init();
    const db = await this.getDb();
    const photo: StoredPhoto = {
      photoId: genUuid(),
      storeId: DEMO_STORE_ID,
      shiftId: params.shiftId,
      dataUrl: params.dataUrl,
      sizeBytes: params.sizeBytes,
      createdAt: new Date().toISOString(),
    };
    const tx = db.transaction(PHOTO_STORE, 'readwrite');
    tx.objectStore(PHOTO_STORE).put(photo);
    await txDone(tx);
    return photo;
  }

  async getPhotosByIds(photoIds: string[]): Promise<StoredPhoto[]> {
    if (!photoIds.length) return [];
    await this.init();
    const db = await this.getDb();
    const tx = db.transaction(PHOTO_STORE, 'readonly');
    const os = tx.objectStore(PHOTO_STORE);
    const photos: StoredPhoto[] = [];
    for (const id of photoIds) {
      const found = await reqToPromise<StoredPhoto | undefined>(os.get(id));
      if (found) photos.push(found);
    }
    await txDone(tx);
    return photos;
  }

  async exportBackup(): Promise<FullBackupPayload> {
    const snap = await this.getSnapshot();
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      ...snap,
    };
  }

  async importBackup(payload: FullBackupPayload, actorId: string): Promise<void> {
    if (payload.schemaVersion !== 1 || !payload.store || !Array.isArray(payload.games)) {
      throw new Error('備份檔格式不正確或版本不符');
    }
    await this.mutate((snap) => {
      snap.store = structuredClone(payload.store);
      snap.users = structuredClone(payload.users || snap.users);
      snap.games = structuredClone(payload.games || []);
      snap.packs = structuredClone(payload.packs || []);
      snap.shifts = structuredClone(payload.shifts || []);
      snap.transactions = structuredClone(payload.transactions || []);
      snap.saleItems = structuredClone(payload.saleItems || []);
      snap.cashAdjustments = structuredClone(payload.cashAdjustments || []);
      snap.auditLogs = structuredClone(payload.auditLogs || []);
      appendAudit(snap, {
        actorId,
        action: 'import_backup',
        targetType: 'store',
        targetId: snap.store.storeId,
        reason: `匯入備份（原匯出時間：${payload.exportedAt}）`,
        payload: { exportedAt: payload.exportedAt },
      });
    });
  }

  async resetDemoData(): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STATE_STORE, PHOTO_STORE], 'readwrite');
    tx.objectStore(STATE_STORE).put(createEmptySeedSnapshot(), SNAPSHOT_KEY);
    tx.objectStore(PHOTO_STORE).clear();
    await txDone(tx);
    this.broadcastChange();
  }
}

export const localRepository = new LocalRepository();
