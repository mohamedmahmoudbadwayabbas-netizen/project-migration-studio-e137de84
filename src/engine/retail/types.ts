import { z } from 'zod';

/** One sellable product with its live numbers (what a store connector would pull). */
export const RetailSkuSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(120),
  category: z.string().max(60),
  supplier: z.string().max(80),
  price: z.number().nonnegative(),
  cost: z.number().positive(),
  stock: z.number().int().nonnegative(),
  dailyDemand: z.number().nonnegative(),
  leadTimeDays: z.number().int().nonnegative(),
  moq: z.number().int().nonnegative(),
  /** Warehouse space one unit takes (shelf units). */
  volume: z.number().nonnegative(),
  /** Optional supplier bulk deal: buy at least minQty to get discountPct off. */
  bulkOffer: z.object({ minQty: z.number().int().positive(), discountPct: z.number().min(0).max(90) }).optional(),
});
export type RetailSku = z.infer<typeof RetailSkuSchema>;

export const RetailScenarioSchema = z.object({
  storeName: z.string().max(120),
  currency: z.string().max(8),
  /** Cash available for purchasing this cycle. */
  cash: z.number().nonnegative(),
  /** Planning window in days. */
  horizonDays: z.number().int().min(7).max(120),
  warehouseCapacity: z.number().positive(),
  /** Monthly opportunity cost of cash tied up in unsold stock (e.g. 0.04 = 4%/month). */
  holdingRatePerMonth: z.number().min(0).max(1),
  skus: z.array(RetailSkuSchema).min(1).max(300),
});
export type RetailScenario = z.infer<typeof RetailScenarioSchema>;

export interface SkuPlan {
  id: string;
  orderQty: number;
  takesBulkOffer: boolean;
  orderCost: number;
  unitsSold: number;
  leftover: number;
  daysOfCover: number;
  stockoutDay: number | null;
  lostSales: number;
}

export interface RetailDecision {
  id: string;
  kind: 'buy' | 'reject_offer' | 'accept_offer' | 'clearance' | 'stockout_risk';
  severity: 'critical' | 'warning' | 'info';
  skuId: string;
  title: string;
  detail: string;
  impact: number;
}

export interface RetailPlan {
  status: 'optimal';
  netProfit: number;
  baselineProfit: number;
  spend: number;
  cashLeft: number;
  warehouseUsed: number;
  lostSalesAvoided: number;
  deadStockValue: number;
  revenueAtRisk: number;
  skus: SkuPlan[];
  decisions: RetailDecision[];
}
