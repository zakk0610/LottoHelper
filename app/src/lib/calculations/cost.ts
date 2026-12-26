export const STANDARD_FACE_VALUES = [100, 200, 300, 500, 1000, 2000] as const;

export const DEFAULT_TICKETS_BY_FACE_VALUE: Record<number, number> = {
  100: 100,
  200: 100,
  300: 100,
  500: 50,
  1000: 25,
  2000: 16,
};

export const DEFAULT_COST_RATE = 92;

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getDefaultTicketsPerPack(
  faceValue: number,
  customMap?: Record<number, number>,
): number {
  if (customMap && customMap[faceValue] && customMap[faceValue] > 0) {
    return customMap[faceValue];
  }
  return DEFAULT_TICKETS_BY_FACE_VALUE[faceValue] ?? 100;
}

/**
 * 依進貨成本率 (%) 換算整本進貨成本與單張成本
 */
export function calcPackCostFromRate(
  faceValue: number,
  totalTickets: number,
  costRate: number,
): { packFaceTotal: number; packCost: number; unitCost: number } {
  const safeFace = Math.max(0, faceValue);
  const safeTickets = Math.max(1, totalTickets);
  const safeRate = Math.max(0, Math.min(200, costRate));
  const packFaceTotal = safeFace * safeTickets;
  const packCost = round2((packFaceTotal * safeRate) / 100);
  const unitCost = round2(packCost / safeTickets);
  return { packFaceTotal, packCost, unitCost };
}

/**
 * 依手動輸入的整本進貨金額，反推成本率 (%) 與單張成本
 */
export function calcRateFromPackCost(
  faceValue: number,
  totalTickets: number,
  packCost: number,
): { packFaceTotal: number; costRate: number; unitCost: number } {
  const safeFace = Math.max(0, faceValue);
  const safeTickets = Math.max(1, totalTickets);
  const safeCost = Math.max(0, packCost);
  const packFaceTotal = safeFace * safeTickets;
  const costRate = packFaceTotal > 0 ? round2((safeCost / packFaceTotal) * 100) : 0;
  const unitCost = round2(safeCost / safeTickets);
  return { packFaceTotal, costRate, unitCost };
}
