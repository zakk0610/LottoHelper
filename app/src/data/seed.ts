import { DEFAULT_COST_RATE, DEFAULT_TICKETS_BY_FACE_VALUE } from '../lib/calculations/cost';
import type { Game, Shift, Store, User } from './types';

export const DEMO_STORE_ID = '00000000-0000-4000-8000-000000000001';
export const DEMO_OWNER_ID = '00000000-0000-4000-8000-000000000101';
export const DEMO_STAFF_ID = '00000000-0000-4000-8000-000000000102';

export function createInitialSeedData(): {
  store: Store;
  users: User[];
  games: Game[];
  initialShift: Shift;
} {
  const now = new Date().toISOString();

  const store: Store = {
    storeId: DEMO_STORE_ID,
    name: '發財彩券行（Demo 門市）',
    defaultOpeningFloat: 20000,
    defaultCostRate: DEFAULT_COST_RATE,
    defaultTicketNoStart: 1,
    defaultTicketsByFaceValue: { ...DEFAULT_TICKETS_BY_FACE_VALUE },
    createdAt: now,
  };

  const users: User[] = [
    {
      userId: DEMO_OWNER_ID,
      storeId: DEMO_STORE_ID,
      name: '王老闆',
      role: 'owner',
      isActive: true,
      createdAt: now,
    },
    {
      userId: DEMO_STAFF_ID,
      storeId: DEMO_STORE_ID,
      name: '小陳（店員）',
      role: 'staff',
      isActive: true,
      createdAt: now,
    },
  ];

  // 依據 BARCODE_SPEC.md 實拍驗證的 3 款 2026 年現行刮刮樂
  const games: Game[] = [
    {
      gameId: '00000000-0000-4000-8000-000000001001',
      storeId: DEMO_STORE_ID,
      gameCode: '5162',
      name: '錢進888',
      faceValue: 100,
      ticketsPerPack: 100,
      ticketNoStart: 1,
      defaultCostRate: DEFAULT_COST_RATE,
      createdAt: now,
    },
    {
      gameId: '00000000-0000-4000-8000-000000001002',
      storeId: DEMO_STORE_ID,
      gameCode: '5173',
      name: '金鑽派對',
      faceValue: 200,
      ticketsPerPack: 100,
      ticketNoStart: 1,
      defaultCostRate: DEFAULT_COST_RATE,
      createdAt: now,
    },
    {
      gameId: '00000000-0000-4000-8000-000000001003',
      storeId: DEMO_STORE_ID,
      gameCode: '5174',
      name: '財氣旺旺旺',
      faceValue: 200,
      ticketsPerPack: 100,
      ticketNoStart: 1,
      defaultCostRate: DEFAULT_COST_RATE,
      createdAt: now,
    },
  ];

  const initialShift: Shift = {
    shiftId: '00000000-0000-4000-8000-000000002001',
    storeId: DEMO_STORE_ID,
    openedBy: DEMO_OWNER_ID,
    openedAt: now,
    openingFloat: store.defaultOpeningFloat,
    terminalLottoSales: 0,
    terminalLottoPayout: 0,
    terminalScratchPayout: 0,
    terminalSportsSales: 0,
    terminalSportsPayout: 0,
    terminalSportsNet: 0,
    scratchSalesTotal: 0,
    cashAdjNet: 0,
    expectedCash: store.defaultOpeningFloat,
    reportPhotoIds: [],
    note: '',
    status: 'open',
  };

  return { store, users, games, initialShift };
}
