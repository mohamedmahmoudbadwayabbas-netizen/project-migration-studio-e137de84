import { z } from 'zod';
import { optimizeRetail } from './optimizer.js';
import type { RetailScenario, RetailSku, ServiceLevelMode } from './types.js';

export const BacktestSkuInputSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(120),
  category: z.string().max(60).default('عام'),
  supplier: z.string().max(80).default('غير محدد'),
  price: z.number().nonnegative(),
  cost: z.number().positive(),
  initialStock: z.number().nonnegative(),
  leadTimeDays: z.number().int().nonnegative(),
  moq: z.number().int().nonnegative().default(0),
  volume: z.number().nonnegative().default(1),
  shelfLifeDays: z.number().int().positive().optional(),
  bulkOffer: z.object({ minQty: z.number().int().positive(), discountPct: z.number().min(0).max(90) }).optional(),
  /** Full chronological daily sales array: [day 0, day 1, ..., day N-1]. */
  dailySales: z.array(z.number().nonnegative()).min(14),
});
export type BacktestSkuInput = z.infer<typeof BacktestSkuInputSchema>;

export const WalkForwardBacktestInputSchema = z.object({
  storeName: z.string().max(120).default('متجر الاختبار'),
  currency: z.string().max(8).default('EGP'),
  initialCashEgp: z.number().nonnegative(),
  warehouseCapacity: z.number().positive(),
  holdingRatePerMonth: z.number().min(0).max(1).default(0.03),
  lookbackDays: z.number().int().min(7).max(90).default(28),
  warmupDays: z.number().int().min(7).max(90).optional(),
  stepDays: z.number().int().min(1).max(30).default(7),
  horizonDays: z.number().int().min(7).max(60).default(14),
  serviceLevel: z.enum(['safe', 'balanced', 'max']).default('balanced'),
  skus: z.array(BacktestSkuInputSchema).min(1).max(100),
});
export type WalkForwardBacktestInput = z.input<typeof WalkForwardBacktestInputSchema>;

export const PolicyMetricsSchema = z.object({
  totalStockoutDays: z.number().int().nonnegative(),
  lostRevenueEgp: z.number().nonnegative(),
  spoilageCostEgp: z.number().nonnegative(),
  averageLockedCashEgp: z.number().nonnegative(),
  netProfitEgp: z.number(),
  wapePct: z.number().nonnegative(),
  endingCashEgp: z.number().nonnegative(),
});
export type PolicyMetrics = z.infer<typeof PolicyMetricsSchema>;

export const WeeklySeriesPointSchema = z.object({
  week: z.number().int().positive(),
  dayStart: z.number().int().nonnegative(),
  engineStockoutDays: z.number().int().nonnegative(),
  baselineStockoutDays: z.number().int().nonnegative(),
  engineLostRevenueEgp: z.number().nonnegative(),
  baselineLostRevenueEgp: z.number().nonnegative(),
  engineSpoilageEgp: z.number().nonnegative(),
  baselineSpoilageEgp: z.number().nonnegative(),
  engineLockedCashEgp: z.number().nonnegative(),
  baselineLockedCashEgp: z.number().nonnegative(),
  engineNetProfitEgp: z.number(),
  baselineNetProfitEgp: z.number(),
});
export type WeeklySeriesPoint = z.infer<typeof WeeklySeriesPointSchema>;

export const BacktestReportSchema = z.object({
  storeName: z.string(),
  currency: z.string(),
  periodDays: z.number().int().positive(),
  weeksSimulated: z.number().int().positive(),
  lookbackDays: z.number().int().positive(),
  engine: PolicyMetricsSchema,
  baseline: PolicyMetricsSchema,
  comparison: z.object({
    stockoutDaysReductionPct: z.number(),
    lostRevenueSavedEgp: z.number(),
    spoilageSavedEgp: z.number(),
    lockedCashDeltaEgp: z.number(),
    netProfitLiftEgp: z.number(),
  }),
  weeklySeries: z.array(WeeklySeriesPointSchema),
});
export type BacktestReport = z.infer<typeof BacktestReportSchema>;

interface SimBatch {
  qty: number;
  expiresAtDay: number;
}

interface InTransitOrder {
  qty: number;
  arrivalDay: number;
  expiresInDays: number | undefined;
}

interface WeekSnapshot {
  stockoutDays: number;
  lostRevenueEgp: number;
  spoilageEgp: number;
  avgLockedCashEgp: number;
  netProfitEgp: number;
}

interface PolicyDecisionResult {
  orders: Map<string, number>;
  forecasts: Map<string, number>;
}

function meanAndStdDev(values: number[]): { mean: number; stdDev: number } {
  if (values.length === 0) return { mean: 0, stdDev: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return { mean, stdDev: Math.sqrt(variance) };
}

function computeUnitOrderCost(sku: BacktestSkuInput, qty: number): number {
  if (qty <= 0) return 0;
  const disc = sku.bulkOffer && qty >= sku.bulkOffer.minQty ? sku.bulkOffer.discountPct / 100 : 0;
  return qty * sku.cost * (1 - disc);
}

/**
 * Baseline policy: Reorder Point + Safety Stock (1.65 * sigma * sqrt(L)),
 * strictly respecting MOQ, warehouse capacity, and available cash.
 */
function decideBaselineOrders(
  skus: BacktestSkuInput[],
  onHandById: Map<string, number>,
  inTransitById: Map<string, number>,
  pastSalesById: Map<string, number[]>,
  availableCash: number,
  warehouseCapacity: number,
  stepDays: number,
): PolicyDecisionResult {
  const orders = new Map<string, number>();
  const forecasts = new Map<string, number>();
  let remainingCash = availableCash;
  const totalFixedSpace = skus.reduce((s, k) => s + (onHandById.get(k.id) ?? 0) * k.volume, 0);
  let remainingSpace = Math.max(0, warehouseCapacity - totalFixedSpace);

  for (const sku of skus) {
    const history = pastSalesById.get(sku.id) ?? [];
    const { mean, stdDev } = meanAndStdDev(history);
    forecasts.set(sku.id, mean);

    const onHand = onHandById.get(sku.id) ?? 0;
    const inTransit = inTransitById.get(sku.id) ?? 0;
    const invPos = onHand + inTransit;
    const safety = 1.65 * stdDev * Math.sqrt(Math.max(1, sku.leadTimeDays));
    const rop = mean * sku.leadTimeDays + safety;

    if (invPos > rop || mean <= 0) {
      orders.set(sku.id, 0);
      continue;
    }

    const target = mean * (sku.leadTimeDays + stepDays) + safety;
    let qty = Math.ceil(Math.max(0, target - invPos));
    if (qty > 0 && qty < sku.moq) qty = sku.moq;

    if (sku.volume > 0) {
      const maxBySpace = Math.floor(remainingSpace / sku.volume);
      qty = Math.min(qty, maxBySpace);
    }

    const unitCost = sku.cost;
    const maxByCash = unitCost > 0 ? Math.floor(remainingCash / unitCost) : qty;
    qty = Math.min(qty, maxByCash);
    if (qty < sku.moq) qty = 0;

    if (qty > 0) {
      const cost = computeUnitOrderCost(sku, qty);
      if (cost <= remainingCash) {
        remainingCash -= cost;
        remainingSpace -= qty * sku.volume;
        orders.set(sku.id, qty);
      } else {
        orders.set(sku.id, 0);
      }
    } else {
      orders.set(sku.id, 0);
    }
  }

  return { orders, forecasts };
}

/**
 * Engine policy: builds a strict Point-in-Time RetailScenario from past sales ONLY
 * and runs optimizeRetail, adjusting for already-in-transit orders.
 */
async function decideEngineOrders(
  config: {
    storeName: string;
    currency: string;
    warehouseCapacity: number;
    holdingRatePerMonth: number;
    horizonDays: number;
    serviceLevel: ServiceLevelMode;
  },
  skus: BacktestSkuInput[],
  onHandById: Map<string, number>,
  inTransitById: Map<string, number>,
  pastSalesById: Map<string, number[]>,
  availableCash: number,
): Promise<PolicyDecisionResult> {
  const forecasts = new Map<string, number>();
  const retailSkus: RetailSku[] = skus.map((sku) => {
    const history = pastSalesById.get(sku.id) ?? [];
    const { mean, stdDev } = meanAndStdDev(history);
    forecasts.set(sku.id, mean);
    return {
      id: sku.id,
      name: sku.name,
      category: sku.category,
      supplier: sku.supplier,
      price: sku.price,
      cost: sku.cost,
      stock: onHandById.get(sku.id) ?? 0,
      dailyDemand: Math.round(mean * 100) / 100,
      demandStdDev: Math.round(stdDev * 100) / 100,
      demandStatus: 'measured',
      leadTimeDays: sku.leadTimeDays,
      moq: sku.moq,
      volume: sku.volume,
      ...(sku.shelfLifeDays !== undefined ? { shelfLifeDays: sku.shelfLifeDays } : {}),
      ...(sku.bulkOffer !== undefined ? { bulkOffer: sku.bulkOffer } : {}),
    };
  });

  const scenario: RetailScenario = {
    storeName: config.storeName,
    currency: config.currency,
    cash: Math.max(0, availableCash),
    horizonDays: config.horizonDays,
    warehouseCapacity: config.warehouseCapacity,
    holdingRatePerMonth: config.holdingRatePerMonth,
    serviceLevel: config.serviceLevel,
    skus: retailSkus,
  };

  const plan = await optimizeRetail(scenario);
  const orders = new Map<string, number>();
  let remainingCash = availableCash;

  for (const sp of plan.skus) {
    const sku = skus.find((k) => k.id === sp.id);
    if (!sku) continue;
    const inTransit = inTransitById.get(sp.id) ?? 0;
    let qty = Math.max(0, sp.orderQty - inTransit);
    if (qty > 0 && qty < sku.moq) {
      qty = 0;
    }
    const cost = computeUnitOrderCost(sku, qty);
    if (cost > remainingCash) {
      qty = 0;
    } else if (qty > 0) {
      remainingCash -= cost;
    }
    orders.set(sp.id, qty);
  }

  return { orders, forecasts };
}

async function simulatePolicy(
  mode: 'engine' | 'baseline',
  parsed: z.infer<typeof WalkForwardBacktestInputSchema>,
  startDay: number,
  totalDays: number,
): Promise<{ metrics: PolicyMetrics; weekly: WeekSnapshot[] }> {
  let cash = parsed.initialCashEgp;
  const batchesById = new Map<string, SimBatch[]>();
  const transitById = new Map<string, InTransitOrder[]>();

  for (const sku of parsed.skus) {
    batchesById.set(sku.id, [
      {
        qty: sku.initialStock,
        expiresAtDay: sku.shelfLifeDays !== undefined ? startDay + sku.shelfLifeDays : Infinity,
      },
    ]);
    transitById.set(sku.id, []);
  }

  let totalStockoutDays = 0;
  let totalLostRevenue = 0;
  let totalSpoilageCost = 0;
  let totalNetProfit = 0;
  let totalLockedCashSum = 0;
  let totalSimDays = 0;
  let wapeNum = 0;
  let wapeDen = 0;
  const weekly: WeekSnapshot[] = [];

  for (let t = startDay; t < totalDays; t += parsed.stepDays) {
    const onHandById = new Map<string, number>();
    const inTransitById = new Map<string, number>();
    const pastSalesById = new Map<string, number[]>();

    for (const sku of parsed.skus) {
      const batches = batchesById.get(sku.id) ?? [];
      onHandById.set(
        sku.id,
        batches.reduce((s, b) => s + b.qty, 0),
      );
      const transit = transitById.get(sku.id) ?? [];
      inTransitById.set(
        sku.id,
        transit.reduce((s, o) => s + o.qty, 0),
      );
      // STRICT POINT-IN-TIME ISOLATION: strictly slice [max(0, t - lookbackDays), t)
      const histStart = Math.max(0, t - parsed.lookbackDays);
      pastSalesById.set(sku.id, sku.dailySales.slice(histStart, t));
    }

    const decision =
      mode === 'engine'
        ? await decideEngineOrders(
            {
              storeName: parsed.storeName,
              currency: parsed.currency,
              warehouseCapacity: parsed.warehouseCapacity,
              holdingRatePerMonth: parsed.holdingRatePerMonth,
              horizonDays: parsed.horizonDays,
              serviceLevel: parsed.serviceLevel,
            },
            parsed.skus,
            onHandById,
            inTransitById,
            pastSalesById,
            cash,
          )
        : decideBaselineOrders(
            parsed.skus,
            onHandById,
            inTransitById,
            pastSalesById,
            cash,
            parsed.warehouseCapacity,
            parsed.stepDays,
          );

    // Place orders at start of week t
    for (const sku of parsed.skus) {
      const qty = decision.orders.get(sku.id) ?? 0;
      if (qty > 0) {
        const orderCost = computeUnitOrderCost(sku, qty);
        if (orderCost <= cash) {
          cash -= orderCost;
          const transit = transitById.get(sku.id) ?? [];
          transit.push({
            qty,
            arrivalDay: t + sku.leadTimeDays,
            expiresInDays: sku.shelfLifeDays,
          });
          transitById.set(sku.id, transit);
        }
      }
    }

    let weekStockoutDays = 0;
    let weekLostRevenue = 0;
    let weekSpoilage = 0;
    let weekLockedCashSum = 0;
    let weekNetProfit = 0;
    const weekEnd = Math.min(t + parsed.stepDays, totalDays);
    const weekDaysCount = Math.max(1, weekEnd - t);

    for (let d = t; d < weekEnd; d++) {
      let dayLockedCash = 0;
      let dayHadStockout = false;

      for (const sku of parsed.skus) {
        const batches = batchesById.get(sku.id) ?? [];
        const transit = transitById.get(sku.id) ?? [];

        // 1. Receive arrivals due on day d
        const remainingTransit: InTransitOrder[] = [];
        for (const ord of transit) {
          if (ord.arrivalDay <= d) {
            batches.push({
              qty: ord.qty,
              expiresAtDay: ord.expiresInDays !== undefined ? d + ord.expiresInDays : Infinity,
            });
          } else {
            remainingTransit.push(ord);
          }
        }
        transitById.set(sku.id, remainingTransit);

        // 2. Expire stale batches before serving day d demand
        batches.sort((a, b) => a.expiresAtDay - b.expiresAtDay);
        const activeBatches: SimBatch[] = [];
        for (const b of batches) {
          if (b.qty <= 0) continue;
          if (b.expiresAtDay < d) {
            const spoilCost = b.qty * sku.cost;
            weekSpoilage += spoilCost;
            totalSpoilageCost += spoilCost;
            weekNetProfit -= spoilCost;
            totalNetProfit -= spoilCost;
          } else {
            activeBatches.push(b);
          }
        }

        // 3. Serve actual historical demand for day d via FIFO
        const actualDemand = sku.dailySales[d] ?? 0;
        const forecastDemand = decision.forecasts.get(sku.id) ?? 0;
        wapeNum += Math.abs(forecastDemand - actualDemand);
        wapeDen += actualDemand;

        let remainingNeed = actualDemand;
        let sold = 0;
        for (const b of activeBatches) {
          if (remainingNeed <= 0) break;
          const take = Math.min(b.qty, remainingNeed);
          b.qty -= take;
          remainingNeed -= take;
          sold += take;
        }

        const keptBatches = activeBatches.filter((b) => b.qty > 1e-6);
        batchesById.set(sku.id, keptBatches);

        if (sold > 0) {
          const rev = sold * sku.price;
          const margin = sold * (sku.price - sku.cost);
          cash += rev;
          weekNetProfit += margin;
          totalNetProfit += margin;
        }

        if (remainingNeed > 1e-6) {
          dayHadStockout = true;
          const lostRev = remainingNeed * sku.price;
          weekLostRevenue += lostRev;
          totalLostRevenue += lostRev;
        }

        const dayStock = keptBatches.reduce((s, b) => s + b.qty, 0);
        dayLockedCash += dayStock * sku.cost;
      }

      if (dayHadStockout) {
        weekStockoutDays += 1;
        totalStockoutDays += 1;
      }
      weekLockedCashSum += dayLockedCash;
      totalLockedCashSum += dayLockedCash;
      totalSimDays += 1;
    }

    weekly.push({
      week: weekly.length + 1,
      dayStart: t,
      stockoutDays: weekStockoutDays,
      lostRevenueEgp: Math.round(weekLostRevenue),
      spoilageEgp: Math.round(weekSpoilage),
      avgLockedCashEgp: Math.round(weekLockedCashSum / weekDaysCount),
      netProfitEgp: Math.round(weekNetProfit),
    });
  }

  const metrics: PolicyMetrics = {
    totalStockoutDays,
    lostRevenueEgp: Math.round(totalLostRevenue),
    spoilageCostEgp: Math.round(totalSpoilageCost),
    averageLockedCashEgp: totalSimDays > 0 ? Math.round(totalLockedCashSum / totalSimDays) : 0,
    netProfitEgp: Math.round(totalNetProfit),
    wapePct: wapeDen > 0 ? Math.round((wapeNum / wapeDen) * 1000) / 10 : 0,
    endingCashEgp: Math.round(cash),
  };

  return { metrics, weekly };
}

/**
 * True Walk-Forward Historical Backtest Harness (Phase 4).
 * Replays historical weeks chronologically with zero future leakage,
 * comparing the MILP Decision Engine against a fair Reorder-Point + Safety-Stock baseline.
 */
export async function runWalkForwardBacktest(input: WalkForwardBacktestInput): Promise<BacktestReport> {
  const parsed = WalkForwardBacktestInputSchema.parse(input);
  const totalDays = Math.min(...parsed.skus.map((s) => s.dailySales.length));
  const startDay = parsed.warmupDays ?? Math.min(parsed.lookbackDays, Math.max(7, Math.floor(totalDays / 4)));

  if (totalDays <= startDay) {
    throw new Error(`Backtest requires totalDays (${totalDays}) > startDay (${startDay})`);
  }

  const [engineRes, baselineRes] = await Promise.all([
    simulatePolicy('engine', parsed, startDay, totalDays),
    simulatePolicy('baseline', parsed, startDay, totalDays),
  ]);

  const weeklySeries: WeeklySeriesPoint[] = engineRes.weekly.map((ew, idx) => {
    const bw = baselineRes.weekly[idx]!;
    return {
      week: ew.week,
      dayStart: ew.dayStart,
      engineStockoutDays: ew.stockoutDays,
      baselineStockoutDays: bw.stockoutDays,
      engineLostRevenueEgp: ew.lostRevenueEgp,
      baselineLostRevenueEgp: bw.lostRevenueEgp,
      engineSpoilageEgp: ew.spoilageEgp,
      baselineSpoilageEgp: bw.spoilageEgp,
      engineLockedCashEgp: ew.avgLockedCashEgp,
      baselineLockedCashEgp: bw.avgLockedCashEgp,
      engineNetProfitEgp: ew.netProfitEgp,
      baselineNetProfitEgp: bw.netProfitEgp,
    };
  });

  const baseSO = baselineRes.metrics.totalStockoutDays;
  const engSO = engineRes.metrics.totalStockoutDays;
  const stockoutDaysReductionPct =
    baseSO > 0 ? Math.round(((baseSO - engSO) / baseSO) * 1000) / 10 : engSO === 0 ? 0 : -100;

  return BacktestReportSchema.parse({
    storeName: parsed.storeName,
    currency: parsed.currency,
    periodDays: totalDays - startDay,
    weeksSimulated: weeklySeries.length,
    lookbackDays: parsed.lookbackDays,
    engine: engineRes.metrics,
    baseline: baselineRes.metrics,
    comparison: {
      stockoutDaysReductionPct,
      lostRevenueSavedEgp: baselineRes.metrics.lostRevenueEgp - engineRes.metrics.lostRevenueEgp,
      spoilageSavedEgp: baselineRes.metrics.spoilageCostEgp - engineRes.metrics.spoilageCostEgp,
      lockedCashDeltaEgp: engineRes.metrics.averageLockedCashEgp - baselineRes.metrics.averageLockedCashEgp,
      netProfitLiftEgp: engineRes.metrics.netProfitEgp - baselineRes.metrics.netProfitEgp,
    },
    weeklySeries,
  });
}
