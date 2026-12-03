import { Model, sum } from '@bubblyworld/highs-ts';
import { isUsableSolverStatus, solveHighsModel } from '../highs-wasm.server.js';
import { MISSING_DEMAND_MESSAGE } from './store-mapper.js';
import {
  RetailScenarioSchema,
  type RetailDecision,
  type RetailPlan,
  type RetailScenario,
  type RetailSku,
  type ServiceLevelMode,
  type SkuPlan,
} from './types.js';

type Var = ReturnType<Model['numVar']>;

const SERVICE_Z: Record<ServiceLevelMode, number> = {
  safe: 2.05, // ~98%
  balanced: 1.65, // ~95%
  max: 1.28, // ~90%
};

export function effectiveDailyDemand(sku: RetailSku): number {
  if (sku.demandScenarios) {
    const w = sku.demandScenarios.weights ?? { pessimistic: 0.25, base: 0.5, optimistic: 0.25 };
    const totalW = w.pessimistic + w.base + w.optimistic;
    if (totalW > 0) {
      return (
        (sku.demandScenarios.pessimistic * w.pessimistic +
          sku.demandScenarios.base * w.base +
          sku.demandScenarios.optimistic * w.optimistic) /
        totalW
      );
    }
  }
  return sku.dailyDemand;
}

export function computeSafetyStock(sku: RetailSku, serviceLevel: ServiceLevelMode = 'balanced'): number {
  const z = SERVICE_Z[serviceLevel];
  const stdDev =
    sku.demandStdDev !== undefined
      ? sku.demandStdDev
      : sku.demandScenarios
        ? Math.max(0, (sku.demandScenarios.optimistic - sku.demandScenarios.pessimistic) / 4)
        : 0;
  if (stdDev <= 0) return 0;
  return Math.round(z * stdDev * Math.sqrt(Math.max(1, sku.leadTimeDays)) * 100) / 100;
}

export interface BatchExpiryAnalysis {
  wasteUnits: number;
  wasteCost: number;
  atRiskBatches: Array<{ batchId: string; expiringUnits: number; expiresInDays: number; suggestedDiscountPct: number }>;
}

/**
 * FIFO batch consumption analysis (R2): oldest batch sells first.
 */
export function analyzeFifoBatches(sku: RetailSku, dailyDemand: number): BatchExpiryAnalysis {
  if (!sku.batches || sku.batches.length === 0) {
    return { wasteUnits: 0, wasteCost: 0, atRiskBatches: [] };
  }
  const sorted = [...sku.batches].sort((a, b) => a.expiresInDays - b.expiresInDays);
  let consumedDays = 0;
  let wasteUnits = 0;
  const atRiskBatches: BatchExpiryAnalysis['atRiskBatches'] = [];

  for (const batch of sorted) {
    if (batch.quantity <= 0) continue;
    const availableDays = Math.max(0, batch.expiresInDays - consumedDays);
    const sellable = dailyDemand > 0 ? Math.min(batch.quantity, availableDays * dailyDemand) : 0;
    const expiring = Math.max(0, batch.quantity - sellable);
    if (dailyDemand > 0) {
      consumedDays += sellable / dailyDemand;
    }
    if (expiring > 0.01) {
      wasteUnits += expiring;
      const urgencyPct = batch.expiresInDays <= 5 ? 25 : batch.expiresInDays <= 10 ? 20 : 15;
      atRiskBatches.push({
        batchId: batch.batchId,
        expiringUnits: Math.round(expiring * 100) / 100,
        expiresInDays: batch.expiresInDays,
        suggestedDiscountPct: urgencyPct,
      });
    }
  }

  return {
    wasteUnits: Math.round(wasteUnits * 100) / 100,
    wasteCost: Math.round(wasteUnits * sku.cost),
    atRiskBatches,
  };
}

/** Units the SKU can sell in the window if it had unlimited supply after the order lands. */
export function sellableCap(sku: RetailSku, horizon: number, dailyDemandOverride?: number) {
  const d = dailyDemandOverride ?? effectiveDailyDemand(sku);
  const beforeArrival = Math.min(sku.stock, d * Math.min(sku.leadTimeDays, horizon));
  const afterArrival = d * Math.max(horizon - sku.leadTimeDays, 0);
  return { demand: d * horizon, withOrder: beforeArrival + afterArrival };
}

interface SolveOpts {
  /** Force a bulk offer on (true) or off (false) for one SKU. */
  forceOffer?: { skuId: string; take: boolean };
  /** Forbid all purchases (baseline: do nothing). */
  noPurchases?: boolean;
}

interface CoreResult {
  status: 'optimal' | 'suboptimal';
  profit: number;
  rows: { id: string; x: number; bulk: boolean; cost: number; sold: number; leftover: number; wasteCost: number }[];
}

/**
 * Deterministic purchase-allocation MILP (R1 & R2).
 * max Σ margin·sold + bulk savings − realistic carry cost − perishability waste cost
 */
async function solveCore(sc: RetailScenario, opts: SolveOpts = {}): Promise<CoreResult> {
  const H = sc.horizonDays;
  const holdRate = sc.holdingRatePerMonth * (H / 30);
  const serviceLevel = sc.serviceLevel ?? 'balanced';
  const maxCoverDays = sc.maxCoverDays ?? Math.max(Math.round(H * 1.5), 45);
  const model = new Model();
  const obj: ReturnType<Var['times']>[] = [];
  const spend: ReturnType<Var['times']>[] = [];
  const space: ReturnType<Var['times']>[] = [];
  const vars: {
    id: string;
    xn: Var;
    xb: Var | null;
    y: Var | null;
    sold: Var;
    cost: number;
    disc: number;
    stock: number;
    wasteCost: number;
  }[] = [];
  let fixedSpace = 0;
  let totalWasteCost = 0;

  sc.skus.forEach((s, i) => {
    const effDemand = effectiveDailyDemand(s);
    const safety = computeSafetyStock(s, serviceLevel);
    const cap = sellableCap(s, H, effDemand);
    const batchAnalysis = analyzeFifoBatches(s, effDemand);
    totalWasteCost += batchAnalysis.wasteCost;

    const targetStockCeiling = effDemand * maxCoverDays + safety;
    const maxNeededByCover = Math.max(0, Math.ceil(targetStockCeiling - s.stock));
    const shelfLifeCap =
      s.shelfLifeDays !== undefined
        ? Math.max(0, Math.floor(effDemand * s.shelfLifeDays - Math.min(s.stock, effDemand * s.shelfLifeDays)))
        : Infinity;

    const rawMaxBuy = Math.min(maxNeededByCover, shelfLifeCap);
    const maxBuy = opts.noPurchases || s.demandStatus === 'missing' ? 0 : Math.max(0, rawMaxBuy);

    const xn = model.intVar(0, maxBuy, `xn_${i}`);
    const sold = model.numVar(0, cap.demand, `sold_${i}`);
    const z = model.boolVar(`z_${i}`);
    let xb: Var | null = null;
    let y: Var | null = null;
    const disc = s.bulkOffer ? s.bulkOffer.discountPct / 100 : 0;

    if (s.bulkOffer && !opts.noPurchases && s.demandStatus !== 'missing' && maxBuy >= s.bulkOffer.minQty) {
      xb = model.intVar(0, maxBuy, `xb_${i}`);
      y = model.boolVar(`y_${i}`);
      model.addConstraint(xb.minus(y.times(s.bulkOffer.minQty)).geq(0), `bmin_${i}`);
      model.addConstraint(xb.minus(y.times(maxBuy)).leq(0), `bmax_${i}`);
      model.addConstraint(xn.plus(y.times(maxBuy)).leq(maxBuy), `bexcl_${i}`);
      if (opts.forceOffer?.skuId === s.id) model.addConstraint(y.times(1).eq(opts.forceOffer.take ? 1 : 0), `force_${i}`);
    }
    const total = xb ? xn.plus(xb) : xn.times(1);
    model.addConstraint(total.minus(z.times(Math.max(s.moq, 1))).geq(0), `moq_${i}`);
    model.addConstraint(total.minus(z.times(maxBuy)).leq(0), `moqz_${i}`);

    // sales limits
    model.addConstraint(sold.minus(total).leq(s.stock), `stock_${i}`);
    if (cap.withOrder < cap.demand) {
      model.addConstraint(sold.times(1).leq(Math.max(cap.withOrder, Math.min(s.stock, cap.demand))), `lead_${i}`);
    }

    // Realistic end-of-horizon carry penalty prevents bulk-buying slow movers just for salvage
    const unitHold = s.cost * holdRate * 1.5;
    obj.push(sold.times(s.price - s.cost + unitHold));
    obj.push(xn.times(-unitHold));
    spend.push(xn.times(s.cost));
    space.push(xn.times(s.volume));
    if (xb) {
      obj.push(xb.times(s.cost * disc - unitHold));
      spend.push(xb.times(s.cost * (1 - disc)));
      space.push(xb.times(s.volume));
    }
    fixedSpace += s.stock * s.volume;
    vars.push({
      id: s.id,
      xn,
      xb,
      y,
      sold,
      cost: s.cost,
      disc,
      stock: s.stock,
      wasteCost: batchAnalysis.wasteCost,
    });
  });

  model.addConstraint(sum(...spend).leq(sc.cash), 'cash');
  model.addConstraint(sum(...space).leq(Math.max(sc.warehouseCapacity - fixedSpace, 0)), 'warehouse');
  model.maximize(sum(...obj));

  const sol = await solveHighsModel(model, { timeLimitSec: 4.5 });
  if (!isUsableSolverStatus(sol.status)) {
    throw new Error(`solver status ${sol.status}`);
  }

  const constHold = sc.skus.reduce((a, s) => a + s.stock * s.cost * holdRate * 1.5, 0);
  const rows = vars.map((v) => {
    const xn = Math.round(sol.getValue(v.xn) ?? 0);
    const xb = v.xb ? Math.round(sol.getValue(v.xb) ?? 0) : 0;
    const sold = Math.round((sol.getValue(v.sold) ?? 0) * 100) / 100;
    const x = xn + xb;
    return {
      id: v.id,
      x,
      bulk: xb > 0,
      cost: xn * v.cost + xb * v.cost * (1 - v.disc),
      sold,
      leftover: v.stock + x - sold,
      wasteCost: v.wasteCost,
    };
  });
  const profit = (sol.objective ?? 0) - constHold - totalWasteCost;
  return { status: sol.status === 'optimal' ? 'optimal' : 'suboptimal', profit, rows };
}

const r0 = (n: number) => Math.round(n);
const fmt = (n: number, cur: string) => `${Math.round(n).toLocaleString('en-US')} ${cur === 'EGP' ? 'ج.م' : cur}`;
const fmtCover = (cover: number) => (Number.isFinite(cover) ? `${cover.toFixed(1)} يوم` : 'لا يوجد طلب');

export async function optimizeRetail(input: RetailScenario): Promise<RetailPlan> {
  const sc = RetailScenarioSchema.parse(input);
  const H = sc.horizonDays;
  const serviceLevel = sc.serviceLevel ?? 'balanced';
  const [best, base] = await Promise.all([solveCore(sc), solveCore(sc, { noPurchases: true })]);
  const bestById = new Map(best.rows.map((r) => [r.id, r]));
  const baseById = new Map(base.rows.map((r) => [r.id, r]));
  const decisions: RetailDecision[] = [];
  const skus: SkuPlan[] = [];
  let lostAvoided = 0;
  let deadStock = 0;
  let revenueAtRisk = 0;
  let totalWasteCost = 0;

  for (const s of sc.skus) {
    const row = bestById.get(s.id);
    const baseRow = baseById.get(s.id);
    if (!row || !baseRow) {
      throw new Error(`Missing solver row for SKU ${s.id}`);
    }
    const effDemand = effectiveDailyDemand(s);
    const safety = computeSafetyStock(s, serviceLevel);
    const batchAnalysis = analyzeFifoBatches(s, effDemand);
    totalWasteCost += batchAnalysis.wasteCost;

    const demand = effDemand * H;
    const cover = effDemand > 0 ? s.stock / effDemand : Infinity;
    const lost = Math.max(demand - row.sold, 0);
    const baseLost = Math.max(demand - baseRow.sold, 0);
    lostAvoided += (baseLost - lost) * s.price;
    if (cover < s.leadTimeDays) revenueAtRisk += (s.leadTimeDays - cover) * effDemand * s.price;

    skus.push({
      id: s.id,
      orderQty: row.x,
      takesBulkOffer: row.bulk,
      orderCost: r0(row.cost),
      unitsSold: r0(row.sold),
      leftover: r0(row.leftover),
      daysOfCover: Number.isFinite(cover) ? Math.round(cover * 10) / 10 : 999,
      stockoutDay:
        effDemand > 0
          ? cover < s.leadTimeDays
            ? Math.floor(cover)
            : s.stock + row.x < demand
              ? Math.floor((s.stock + row.x) / effDemand)
              : null
          : null,
      lostSales: r0(lost * s.price),
      safetyStock: r0(safety),
      wasteCost: batchAnalysis.wasteCost,
    });

    if (s.demandStatus === 'missing') {
      decisions.push({
        id: `missing_${s.id}`,
        kind: 'missing_data',
        severity: 'warning',
        skuId: s.id,
        title: `«${s.name}»: ${MISSING_DEMAND_MESSAGE}`,
        detail: 'لم يُدرج هذا الصنف في توصيات الشراء التلقائية لعدم توفر تاريخ مبيعات كافٍ.',
        impact: 0,
      });
    } else if (row.x > 0) {
      const urgent = cover <= s.leadTimeDays + 2;
      decisions.push({
        id: `buy_${s.id}`,
        kind: 'buy',
        severity: urgent ? 'critical' : 'info',
        skuId: s.id,
        title: `اطلب ${row.x} قطعة من «${s.name}»${row.bulk ? ' بعرض الكمية' : ''}`,
        detail: `المخزون يغطي ${fmtCover(cover)} والمورد «${s.supplier}» يحتاج ${s.leadTimeDays} يوم. التكلفة ${fmt(row.cost, sc.currency)}.`,
        impact: r0((baseLost - lost) * (s.price - s.cost)),
      });
    } else if (cover < H && lost > 0.5 && effDemand > 0) {
      const urgent = cover < s.leadTimeDays;
      decisions.push({
        id: `risk_${s.id}`,
        kind: 'stockout_risk',
        severity: urgent ? 'critical' : 'warning',
        skuId: s.id,
        title: `«${s.name}» سينفد خلال ${cover.toFixed(1)} يوم ولم يُموَّل شراؤه`,
        detail: `السيولة أو المساحة أعطت أولوية لأصناف أربح. زيادة الكاش قد تغيّر ذلك.`,
        impact: -r0(lost * (s.price - s.cost)),
      });
    }

    for (const b of batchAnalysis.atRiskBatches) {
      const savedLoss = r0(b.expiringUnits * s.cost);
      decisions.push({
        id: `expiry_${s.id}_${b.batchId}`,
        kind: 'expiry_markdown',
        severity: b.expiresInDays <= 7 ? 'critical' : 'warning',
        skuId: s.id,
        title: `تخفيض ${b.suggestedDiscountPct}% على «${s.name}» (دفعة ${b.batchId})`,
        detail: `${b.expiringUnits} وحدة مهددة بالتلف خلال ${b.expiresInDays} يومًا بالسعر العادي. التخفيض ينقذ ${fmt(savedLoss, sc.currency)} من الهدر.`,
        impact: savedLoss,
      });
    }

    if (s.bulkOffer && s.demandStatus !== 'missing') {
      const alt = await solveCore(sc, { forceOffer: { skuId: s.id, take: !row.bulk } }).catch(() => null);
      if (!alt) {
        decisions.push({
          id: `offer_${s.id}`,
          kind: 'reject_offer',
          severity: 'info',
          skuId: s.id,
          title: `ارفض عرض «${s.supplier}»: ${s.bulkOffer.minQty} قطعة بخصم ${s.bulkOffer.discountPct}%`,
          detail: `الكاش أو مساحة المخزن أو سقف التغطية لا تسمح بهذه الكمية.`,
          impact: 0,
        });
      } else {
        const diff = best.profit - alt.profit;
        const diffRounded = r0(diff);
        decisions.push({
          id: `offer_${s.id}`,
          kind: row.bulk ? 'accept_offer' : 'reject_offer',
          severity: row.bulk ? 'info' : 'warning',
          skuId: s.id,
          title: row.bulk
            ? `اقبل عرض «${s.supplier}»: ${s.bulkOffer.minQty} قطعة بخصم ${s.bulkOffer.discountPct}%`
            : `ارفض عرض «${s.supplier}»: ${s.bulkOffer.minQty} قطعة بخصم ${s.bulkOffer.discountPct}%`,
          detail: row.bulk
            ? `العرض يزيد الربح المتوقع ${fmt(Math.max(diff, 0), sc.currency)} مقارنة برفضه.`
            : diffRounded > 0
              ? `قبوله يحبس كاشًا في «${s.name}» ويخفض الربح المتوقع ${fmt(diffRounded, sc.currency)} مقارنة بتوجيه المبلغ لأصناف أسرع دورانًا.`
              : `لا يحقق عائدًا إضافيًا مقارنة بتوجيه السيولة لأصناف أخرى أسرع دورانًا.`,
          impact: diffRounded,
        });
      }
    }

    const excess = s.stock - demand * 2;
    if (excess > 0) {
      const tied = excess * s.cost;
      deadStock += tied;
      decisions.push({
        id: `clear_${s.id}`,
        kind: 'clearance',
        severity: 'warning',
        skuId: s.id,
        title: `«${s.name}» راكد: ${r0(excess)} قطعة فائضة`,
        detail: Number.isFinite(cover)
          ? `المخزون يكفي ${Math.round(cover)} يومًا. فك ${fmt(tied, sc.currency)} بعرض أو باقة يحرر سيولة لأصناف سريعة.`
          : `لا يوجد طلب حاليًا. فك ${fmt(tied, sc.currency)} بعرض أو باقة يحرر سيولة لأصناف سريعة.`,
        impact: r0(tied),
      });
    }
  }

  const order = { critical: 0, warning: 1, info: 2 } as const;
  decisions.sort((a, b) => order[a.severity] - order[b.severity] || Math.abs(b.impact) - Math.abs(a.impact));
  const spend = best.rows.reduce((a, r) => a + r.cost, 0);
  const used = sc.skus.reduce((a, s) => a + (s.stock + (bestById.get(s.id)?.x ?? 0)) * s.volume, 0);

  return {
    status: best.status,
    netProfit: r0(best.profit),
    baselineProfit: r0(base.profit),
    spend: r0(spend),
    cashLeft: r0(sc.cash - spend),
    warehouseUsed: r0(used),
    lostSalesAvoided: r0(lostAvoided),
    deadStockValue: r0(deadStock),
    revenueAtRisk: r0(revenueAtRisk),
    totalWasteCost: r0(totalWasteCost),
    skus,
    decisions,
  };
}
