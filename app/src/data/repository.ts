import type {
  AuditLog,
  CashAdjustment,
  CashAdjustmentType,
  Game,
  Pack,
  PackStatus,
  SaleItem,
  Shift,
  SoldVia,
  Store,
  StoredPhoto,
  Transaction,
  User,
} from './types';
import type { FullBackupPayload } from '../lib/export/exporters';

export interface CreateGameInput {
  gameCode: string;
  name: string;
  faceValue: number;
  ticketsPerPack: number;
  ticketNoStart: 0 | 1;
  defaultCostRate: number;
}

export interface ReceivePackInput {
  gameId: string;
  edition: string;
  reservedDigit: string;
  bookNo: string;
  totalTickets: number;
  costRate: number;
  packCost: number;
  receivedBy: string;
}

export interface UpdatePackCostInput {
  packId: string;
  costRate: number;
  packCost: number;
  actorId: string;
  syncSoldItems: boolean;
  reason?: string;
}

export interface CheckoutItemInput {
  gameId: string;
  edition: string;
  reservedDigit: string;
  bookNo: string;
  ticketNo: string;
  barcodeRaw: string;
  barcodeFormatted: string;
  soldVia: SoldVia;
}

export interface CheckoutInput {
  shiftId: string;
  deviceId: string;
  cashierId: string;
  items: CheckoutItemInput[];
  helperTerminalSales: number;
  helperTerminalPrize: number;
}

export interface CheckoutConflictError {
  code: 'DUPLICATE_SOLD_BARCODE';
  conflicts: Array<{
    barcodeRaw: string;
    barcodeFormatted: string;
    soldAt: string;
    txId: string;
  }>;
}

export interface CloseShiftInput {
  shiftId: string;
  closedBy: string;
  terminalLottoSales: number;
  terminalLottoPayout: number;
  terminalScratchPayout: number;
  terminalSportsSales: number;
  terminalSportsPayout: number;
  actualCash: number;
  reportPhotoIds: string[];
  note: string;
  openNextShift: boolean;
  nextOpeningFloat?: number;
}

export interface StoreSnapshot {
  store: Store;
  users: User[];
  games: Game[];
  packs: Pack[];
  shifts: Shift[];
  transactions: Transaction[];
  saleItems: SaleItem[];
  cashAdjustments: CashAdjustment[];
  auditLogs: AuditLog[];
}

/**
 * 統一資料存取介面：
 * - 目前 Demo 期由 LocalRepository（IndexedDB + BroadcastChannel）實作
 * - 日後上線多手機同步時，可直接替換為 SupabaseRepository 而不更動業務頁面
 */
export interface DataRepository {
  init(): Promise<void>;
  getSnapshot(): Promise<StoreSnapshot>;
  subscribe(listener: () => void): () => void;

  // Store & Settings
  updateStoreSettings(
    patch: Partial<
      Pick<
        Store,
        'name' | 'defaultOpeningFloat' | 'defaultCostRate' | 'defaultTicketNoStart' | 'defaultTicketsByFaceValue'
      >
    >,
    actorId: string,
  ): Promise<Store>;

  // Games
  createOrUpdateGame(input: CreateGameInput, actorId: string): Promise<Game>;

  // Packs (Inventory)
  receivePack(input: ReceivePackInput): Promise<Pack>;
  updatePackCost(input: UpdatePackCostInput): Promise<Pack>;
  updatePackStatus(packId: string, status: PackStatus, actorId: string, reason?: string): Promise<Pack>;

  // POS Checkout & Void
  findSoldItemByBarcode(barcodeRaw: string): Promise<SaleItem | undefined>;
  checkout(input: CheckoutInput): Promise<{ transaction: Transaction; items: SaleItem[] }>;
  voidSaleItems(params: {
    saleItemIds: string[];
    reason: string;
    actorId: string;
    allowLockedShift?: boolean;
  }): Promise<{ voidedCount: number; refundedAmount: number }>;

  // Cash Adjustments & Shifts
  addCashAdjustment(input: {
    shiftId: string;
    adjType: CashAdjustmentType;
    amount: number;
    note: string;
    actorId: string;
  }): Promise<CashAdjustment>;
  openShift(params: { openingFloat: number; openedBy: string }): Promise<Shift>;
  closeShift(input: CloseShiftInput): Promise<{ closedShift: Shift; nextShift?: Shift }>;
  unlockShift(params: { shiftId: string; actorId: string; reason: string }): Promise<Shift>;

  // Photos
  savePhoto(params: { shiftId: string; dataUrl: string; sizeBytes: number }): Promise<StoredPhoto>;
  getPhotosByIds(photoIds: string[]): Promise<StoredPhoto[]>;

  // Backup / Restore / Reset
  exportBackup(): Promise<FullBackupPayload>;
  importBackup(payload: FullBackupPayload, actorId: string): Promise<void>;
  resetDemoData(): Promise<void>;
}
