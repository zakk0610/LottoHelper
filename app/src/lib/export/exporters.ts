import type {
  AuditLog,
  CashAdjustment,
  Game,
  Pack,
  SaleItem,
  Shift,
  Store,
  Transaction,
  User,
} from '../../data/types';

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\n');
}

export function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildSaleItemsCsv(params: {
  items: SaleItem[];
  gamesById: Map<string, Game>;
  usersById: Map<string, User>;
  txById: Map<string, Transaction>;
  includeCost: boolean;
}): string {
  const headers = [
    '時間',
    '交易編號',
    '操作員',
    '狀態',
    '售出方式',
    '遊戲編號',
    '品名',
    '票面序號',
    '本號',
    '張號',
    '面額',
    ...(params.includeCost ? ['單張成本', '單張毛利'] : []),
    '作廢原因',
  ];

  const rows = params.items.map((item) => {
    const game = params.gamesById.get(item.gameId);
    const tx = params.txById.get(item.txId);
    const cashier = tx ? params.usersById.get(tx.cashierId)?.name || tx.cashierId : '';
    const margin = item.status === 'sold' ? item.faceValue - item.unitCost : 0;
    return [
      new Date(item.createdAt).toLocaleString('zh-TW', { hour12: false }),
      item.txId.slice(0, 8),
      cashier,
      item.status === 'sold' ? '已售' : '已作廢',
      item.soldVia === 'whole_pack' ? '整本賣' : '單張掃',
      game?.gameCode || '',
      game?.name || '',
      item.barcodeFormatted,
      item.bookNo,
      item.ticketNo,
      item.faceValue,
      ...(params.includeCost ? [item.unitCost, margin] : []),
      item.voidReason || '',
    ];
  });

  return buildCsv(headers, rows);
}

export function buildInventoryCsv(params: {
  packs: Pack[];
  gamesById: Map<string, Game>;
  includeCost: boolean;
}): string {
  const headers = [
    '入庫時間',
    '遊戲編號',
    '品名',
    '本號',
    '面額',
    '總張數',
    '已售張數',
    '剩餘張數',
    '剩餘面額',
    '狀態',
    '自動補建',
    ...(params.includeCost ? ['進貨折數(%)', '整本成本', '單張成本'] : []),
  ];

  const rows = params.packs.map((pack) => {
    const game = params.gamesById.get(pack.gameId);
    const remaining = Math.max(0, pack.totalTickets - pack.soldTickets);
    const faceValue = game?.faceValue || 0;
    return [
      new Date(pack.receivedAt).toLocaleString('zh-TW', { hour12: false }),
      game?.gameCode || '',
      game?.name || '',
      pack.bookNo,
      faceValue,
      pack.totalTickets,
      pack.soldTickets,
      remaining,
      remaining * faceValue,
      pack.status === 'in_stock' ? '在庫' : pack.status === 'sold_out' ? '售罄' : '已退回台彩',
      pack.isAutoCreated ? '是' : '否',
      ...(params.includeCost ? [pack.costRate, pack.packCost, pack.unitCost] : []),
    ];
  });

  return buildCsv(headers, rows);
}

export function buildShiftsCsv(params: {
  shifts: Shift[];
  usersById: Map<string, User>;
}): string {
  const headers = [
    '開班時間',
    '結班時間',
    '狀態',
    '開班人員',
    '結班人員',
    '固定底金',
    '電腦銷售',
    '電腦兌獎',
    '立即型兌獎',
    '運彩銷售',
    '運彩兌獎',
    '運彩淨額',
    '刮刮樂實掃賣額',
    '現金調整淨額',
    '應有現金',
    '實點現金',
    '班別帳差',
    '備註',
  ];

  const rows = params.shifts.map((s) => [
    new Date(s.openedAt).toLocaleString('zh-TW', { hour12: false }),
    s.closedAt ? new Date(s.closedAt).toLocaleString('zh-TW', { hour12: false }) : '',
    s.status === 'open' ? '進行中' : '已鎖帳',
    params.usersById.get(s.openedBy)?.name || s.openedBy,
    s.closedBy ? params.usersById.get(s.closedBy)?.name || s.closedBy : '',
    s.openingFloat,
    s.terminalLottoSales,
    s.terminalLottoPayout,
    s.terminalScratchPayout,
    s.terminalSportsSales,
    s.terminalSportsPayout,
    s.terminalSportsNet,
    s.scratchSalesTotal,
    s.cashAdjNet,
    s.expectedCash,
    s.actualCash ?? '',
    s.cashDiff ?? '',
    s.note || '',
  ]);

  return buildCsv(headers, rows);
}

export interface FullBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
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

export function serializeBackupJson(payload: FullBackupPayload): string {
  return JSON.stringify(payload, null, 2);
}
