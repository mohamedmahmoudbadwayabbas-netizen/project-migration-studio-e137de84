import { z } from 'zod';

export const StockBatchSchema = z.object({
  batchId: z.string().min(1).max(60),
  quantity: z.number().nonnegative(),
  expiresInDays: z.number().int().nonnegative(),
});
export type StockBatch = z.infer<typeof StockBatchSchema>;

export const DemandScenariosSchema = z.object({
  pessimistic: z.number().nonnegative(),
  base: z.number().nonnegative(),
  optimistic: z.number().nonnegative(),
  weights: z
    .object({
      pessimistic: z.number().min(0).max(1),
      base: z.number().min(0).max(1),
      optimistic: z.number().min(0).max(1),
    })
    .optional(),
});
export type DemandScenarios = z.infer<typeof DemandScenariosSchema>;

export type ServiceLevelMode = 'safe' | 'balanced' | 'max';

/** One sellable product with its live numbers (what a store connector would pull). */
export const RetailSkuSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(120),
  category: z.string().max(60),
  supplier: z.string().max(80),
  price: z.number().nonnegative(),
  cost: z.number().positive(),
  stock: z.number().nonnegative(),
  dailyDemand: z.number().nonnegative(),
  leadTimeDays: z.number().int().nonnegative(),
  moq: z.number().int().nonnegative(),
  /** Warehouse space one unit takes (shelf units). */
  volume: z.number().nonnegative(),
  /** Optional shelf-life in days (for perishable R2 modeling). */
  shelfLifeDays: z.number().int().positive().optional(),
  /** Optional FIFO stock batches with expiration countdown. */
  batches: z.array(StockBatchSchema).optional(),
  /** Optional weighted demand scenarios (pessimistic / base / optimistic). */
  demandScenarios: DemandScenariosSchema.optional(),
  /** Optional historical daily demand standard deviation for dynamic safety stock. */
  demandStdDev: z.number().nonnegative().optional(),
  /** Provenance of dailyDemand; 'missing' excludes SKU from automatic buying. */
  demandStatus: z.enum(['measured', 'merchant_input', 'missing']).optional(),
  /** Optional supplier bulk deal: buy at least minQty to get discountPct off. */
  bulkOffer: z.object({ minQty: z.number().int().positive(), discountPct: z.number().min(0).max(90) }).optional(),
});
export type RetailSku = z.infer<typeof RetailSkuSchema>;

export const RetailScenarioSchema = z
  .object({
    storeName: z.string().max(120),
    currency: z.string().max(8),
    /** Cash available for purchasing this cycle. */
    cash: z.number().nonnegative(),
    /** Planning window in days. */
    horizonDays: z.number().int().min(7).max(120),
    warehouseCapacity: z.number().positive(),
    /** Monthly opportunity cost of cash tied up in unsold stock (e.g. 0.04 = 4%/month). */
    holdingRatePerMonth: z.number().min(0).max(1),
    /** Risk/service-level posture for dynamic safety stock (safe=98%, balanced=95%, max=90%). */
    serviceLevel: z.enum(['safe', 'balanced', 'max']).optional(),
    /** Optional cap on days of cover to prevent end-of-horizon bulk salvage bias. */
    maxCoverDays: z.number().int().positive().max(365).optional(),
    skus: z.array(RetailSkuSchema).min(1).max(300),
  })
  .superRefine((sc, ctx) => {
    const seen = new Set<string>();
    sc.skus.forEach((sku, idx) => {
      if (seen.has(sku.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['skus', idx, 'id'],
          message: `Duplicate SKU id: ${sku.id}`,
        });
      }
      seen.add(sku.id);
    });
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
  safetyStock: number;
  wasteCost: number;
}

export interface RetailDecision {
  id: string;
  kind: 'buy' | 'reject_offer' | 'accept_offer' | 'clearance' | 'stockout_risk' | 'missing_data' | 'expiry_markdown';
  severity: 'critical' | 'warning' | 'info';
  skuId: string;
  title: string;
  detail: string;
  impact: number;
}

export interface RetailPlan {
  status: 'optimal' | 'suboptimal';
  netProfit: number;
  baselineProfit: number;
  spend: number;
  cashLeft: number;
  warehouseUsed: number;
  lostSalesAvoided: number;
  deadStockValue: number;
  revenueAtRisk: number;
  totalWasteCost: number;
  skus: SkuPlan[];
  decisions: RetailDecision[];
}
