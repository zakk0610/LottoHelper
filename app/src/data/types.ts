export type UserRole = 'owner' | 'staff';

export type PackStatus = 'in_stock' | 'sold_out' | 'returned';
export type ShiftStatus = 'open' | 'locked';
export type TransactionStatus = 'completed' | 'partially_voided' | 'voided';
export type SaleItemStatus = 'sold' | 'voided';
export type SoldVia = 'single' | 'whole_pack';
export type CashAdjustmentType =
  | 'float_in'
  | 'float_out'
  | 'misc_expense'
  | 'sales_allowance'
  | 'other';

export interface Store {
  storeId: string;
  name: string;
  defaultOpeningFloat: number;
  defaultCostRate: number; // e.g., 92 means 92%
  defaultTicketNoStart: 0 | 1;
  defaultTicketsByFaceValue: Record<number, number>;
  createdAt: string;
}

export interface User {
  userId: string;
  storeId: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export interface Game {
  gameId: string;
  storeId: string;
  gameCode: string; // 4-digit code e.g. '5174'
  name: string;
  faceValue: number;
  ticketsPerPack: number;
  ticketNoStart: 0 | 1;
  defaultCostRate: number; // e.g., 92
  createdAt: string;
}

export interface Pack {
  packId: string;
  storeId: string;
  gameId: string;
  edition: string; // 1 digit
  reservedDigit: string; // 1 digit
  bookNo: string; // 6 digits
  totalTickets: number;
  soldTickets: number;
  costRate: number; // per-pack cost percentage (e.g., 92)
  packCost: number; // total pack purchase cost in NTD
  unitCost: number; // per-ticket cost in NTD
  isAutoCreated: boolean;
  receivedBy: string;
  receivedAt: string;
  status: PackStatus;
}

export interface Shift {
  shiftId: string;
  storeId: string;
  openedBy: string;
  closedBy?: string;
  openedAt: string;
  closedAt?: string;
  openingFloat: number;
  terminalLottoSales: number;
  terminalLottoPayout: number;
  terminalScratchPayout: number;
  terminalSportsSales: number;
  terminalSportsPayout: number;
  terminalSportsNet: number;
  scratchSalesTotal: number;
  cashAdjNet: number;
  expectedCash: number;
  actualCash?: number;
  cashDiff?: number;
  reportPhotoIds: string[];
  note: string;
  status: ShiftStatus;
}

export interface Transaction {
  txId: string;
  storeId: string;
  shiftId: string;
  deviceId: string;
  cashierId: string;
  scratchSales: number; // active (non-voided) scratch sales
  originalScratchSales: number; // original total before voids
  helperTerminalSales: number;
  helperTerminalPrize: number;
  helperNetCollect: number;
  status: TransactionStatus;
  createdAt: string;
}

export interface SaleItem {
  saleItemId: string;
  storeId: string;
  txId: string;
  packId: string;
  gameId: string;
  barcodeRaw: string; // 16 digits
  barcodeFormatted: string; // XXXX-X-XXXXXX-XXX-X-X
  bookNo: string;
  ticketNo: string;
  faceValue: number;
  unitCost: number;
  soldVia: SoldVia;
  status: SaleItemStatus;
  voidReason?: string;
  voidedBy?: string;
  voidedAt?: string;
  createdAt: string;
}

export interface CashAdjustment {
  adjId: string;
  storeId: string;
  shiftId: string;
  adjType: CashAdjustmentType;
  amount: number; // positive = in, negative = out
  note: string;
  actorId: string;
  createdAt: string;
}

export interface AuditLog {
  logId: string;
  storeId: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId?: string;
  reason?: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface StoredPhoto {
  photoId: string;
  storeId: string;
  shiftId: string;
  dataUrl: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CartEntry {
  kind: 'single' | 'whole_pack';
  key: string; // canonicalId for single, or `pack:${gameCode}:${bookNo}` for whole_pack
  gameId: string;
  gameCode: string;
  gameName: string;
  faceValue: number;
  edition: string;
  reservedDigit: string;
  bookNo: string;
  /** For single ticket */
  barcodeRaw?: string;
  barcodeFormatted?: string;
  ticketNo?: string;
  /** For whole pack */
  packId?: string;
  remainingBarcodes?: Array<{
    barcodeRaw: string;
    barcodeFormatted: string;
    ticketNo: string;
  }>;
  ticketCount: number;
  subtotal: number;
  addedAt: number;
}
