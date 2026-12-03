import { Model, sum } from '@bubblyworld/highs-ts';
import { RetailScenarioSchema, type RetailDecision, type RetailPlan, type RetailScenario, type SkuPlan } from './types.js';

type Solution = Awaited<ReturnType<Model['solve']>>;
type Var = ReturnType<Model['numVar']>;

async function solveModel(model: Model): Promise<Solution> {
  const prebuilt = (globalThis as { __highsWasm?: WebAssembly.Module }).__highsWasm;
  return model.solve(
    prebuilt
      ? ({
          moduleOverrides: {
            instantiateWasm: (
              imports: WebAssembly.Imports,
              done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void,
            ) => {
              void WebAssembly.instantiate(prebuilt, imports).then((i) => done(i, prebuilt));
              return {};
            },
          },
        } as Parameters<Model['solve']>[0])
      : undefined,
  );
}

/** Units the SKU can sell in the window if it had unlimited supply after the order lands. */
export function sellableCap(sku: RetailScenario['skus'][number], horizon: number) {
  const beforeArrival = Math.min(sku.stock, sku.dailyDemand * Math.min(sku.leadTimeDays, horizon));
  const afterArrival = sku.dailyDemand * Math.max(horizon - sku.leadTimeDays, 0);
  return { demand: sku.dailyDemand * horizon, withOrder: beforeArrival + afterArrival };
}

interface SolveOpts {
  /** Force a bulk offer on (true) or off (false) for one SKU. */
  forceOffer?: { skuId: string; take: boolean };
  /** Forbid all purchases (baseline: do nothing). */
  noPurchases?: boolean;
}

interface CoreResult {
  profit: number;
  rows: { id: string; x: number; bulk: boolean; cost: number; sold: number; leftover: number }[];
}

/**
 * Deterministic purchase-allocation MILP.
 * max Σ margin·sold + bulk savings − holding cost of leftover stock
 * s.t. cash budget, warehouse space, MOQ, bulk-offer tiers, and demand that only the
 * stock on hand can serve before the supplier's lead time elapses.
 */
async function solveCore(sc: RetailScenario, opts: SolveOpts = {}): Promise<CoreResult> {
  const H = sc.horizonDays;
  const holdRate = sc.holdingRatePerMonth * (H / 30);
  const model = new Model();
  const obj: ReturnType<Var['times']>[] = [];
  const spend: ReturnType<Var['times']>[] = [];
  const space: ReturnType<Var['times']>[] = [];
  const vars: { id: string; xn: Var; xb: Var | null; y: Var | null; sold: Var; cost: number; disc: number; stock: number }[] = [];
  let fixedSpace = 0;

  sc.skus.forEach((s, i) => {
    const cap = sellableCap(s, H);
    const maxBuy = opts.noPurchases ? 0 : Math.ceil(Math.max(cap.demand, s.moq, s.bulkOffer?.minQty ?? 0) * 1.5);
    const xn = model.intVar(0, maxBuy, `xn_${i}`);
    const sold = model.numVar(0, cap.demand, `sold_${i}`);
    const z = model.boolVar(`z_${i}`);
    let xb: Var | null = null;
    let y: Var | null = null;
    const disc = s.bulkOffer ? s.bulkOffer.discountPct / 100 : 0;

    // MOQ: any order is either 0 or ≥ moq
    if (s.bulkOffer && !opts.noPurchases) {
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
      // before the order lands only on-hand stock sells
      model.addConstraint(sold.times(1).leq(Math.max(cap.withOrder, Math.min(s.stock, cap.demand))), `lead_${i}`);
    }

    const unitHold = s.cost * holdRate;
    // Economic profit: margin on units sold − holding cost on stock left at the end
    // (leftover keeps its cost value as inventory). Bulk units earn the discount as saving.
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
    vars.push({ id: s.id, xn, xb, y, sold, cost: s.cost, disc, stock: s.stock });
  });

  model.addConstraint(sum(...spend).leq(sc.cash), 'cash');
  model.addConstraint(sum(...space).leq(Math.max(sc.warehouseCapacity - fixedSpace, 0)), 'warehouse');
  model.maximize(sum(...obj));

  const sol = await solveModel(model);
  if (sol.status !== 'optimal') throw new Error(`solver status ${sol.status}`);

  const constHold = sc.skus.reduce((a, s) => a + s.stock * s.cost * holdRate, 0);
  const rows = vars.map((v) => {
    const xn = Math.round(sol.getValue(v.xn) ?? 0);
    const xb = v.xb ? Math.round(sol.getValue(v.xb) ?? 0) : 0;
    const sold = Math.round((sol.getValue(v.sold) ?? 0) * 100) / 100;
    const x = xn + xb;
    return { id: v.id, x, bulk: xb > 0, cost: xn * v.cost + xb * v.cost * (1 - v.disc), sold, leftover: v.stock + x - sold };
  });
  const profit = (sol.objective ?? 0) - constHold;
  return { profit, rows };
}

const r0 = (n: number) => Math.round(n);
const fmt = (n: number, cur: string) => `${Math.round(n).toLocaleString('en-US')} ${cur === 'EGP' ? 'ج.م' : cur}`;
const fmtCover = (cover: number) => (Number.isFinite(cover) ? `${cover.toFixed(1)} يوم` : 'فترة غير محدودة (صفر مبيعات)');

export async function optimizeRetail(input: RetailScenario): Promise<RetailPlan> {
  const sc = RetailScenarioSchema.parse(input);
  const H = sc.horizonDays;
  const [best, base] = await Promise.all([solveCore(sc), solveCore(sc, { noPurchases: true })]);
  const decisions: RetailDecision[] = [];
  const skus: SkuPlan[] = [];
  let lostAvoided = 0;
  let deadStock = 0;
  let revenueAtRisk = 0;

  for (const s of sc.skus) {
    const row = best.rows.find((r) => r.id === s.id)!;
    const baseRow = base.rows.find((r) => r.id === s.id)!;
    const demand = s.dailyDemand * H;
    const cover = s.dailyDemand > 0 ? s.stock / s.dailyDemand : Infinity;
    const lost = Math.max(demand - row.sold, 0);
    const baseLost = Math.max(demand - baseRow.sold, 0);
    lostAvoided += (baseLost - lost) * s.price;
    if (cover < s.leadTimeDays) revenueAtRisk += (s.leadTimeDays - cover) * s.dailyDemand * s.price;
    skus.push({
      id: s.id,
      orderQty: row.x,
      takesBulkOffer: row.bulk,
      orderCost: r0(row.cost),
      unitsSold: r0(row.sold),
      leftover: r0(row.leftover),
      daysOfCover: Number.isFinite(cover) ? Math.round(cover * 10) / 10 : 999,
      stockoutDay: s.dailyDemand > 0 && (s.stock + row.x) < demand ? Math.floor((s.stock + (cover < s.leadTimeDays ? 0 : row.x)) / s.dailyDemand) : null,
      lostSales: r0(lost * s.price),
    });

    if (row.x > 0) {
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
    } else if (cover < H && lost > 0.5 && s.dailyDemand > 0) {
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

    if (s.bulkOffer) {
      const alt = await solveCore(sc, { forceOffer: { skuId: s.id, take: !row.bulk } }).catch(() => null);
      if (!alt) {
        decisions.push({
          id: `offer_${s.id}`,
          kind: 'reject_offer',
          severity: 'info',
          skuId: s.id,
          title: `ارفض عرض «${s.supplier}»: ${s.bulkOffer.minQty} قطعة بخصم ${s.bulkOffer.discountPct}%`,
          detail: `الكاش أو مساحة المخزن الحالية لا تسمح بهذه الكمية أصلًا.`,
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
          : `لا توجد مبيعات مسجلة لهذا الصنف حاليًا. فك ${fmt(tied, sc.currency)} بعرض أو باقة يحرر سيولة لأصناف سريعة.`,
        impact: r0(tied),
      });
    }
  }

  const order = { critical: 0, warning: 1, info: 2 } as const;
  decisions.sort((a, b) => order[a.severity] - order[b.severity] || Math.abs(b.impact) - Math.abs(a.impact));
  const spend = best.rows.reduce((a, r) => a + r.cost, 0);
  const used = sc.skus.reduce((a, s) => a + (s.stock + (best.rows.find((r) => r.id === s.id)?.x ?? 0)) * s.volume, 0);

  return {
    status: 'optimal',
    netProfit: r0(best.profit),
    baselineProfit: r0(base.profit),
    spend: r0(spend),
    cashLeft: r0(sc.cash - spend),
    warehouseUsed: r0(used),
    lostSalesAvoided: r0(lostAvoided),
    deadStockValue: r0(deadStock),
    revenueAtRisk: r0(revenueAtRisk),
    skus,
    decisions,
  };
}
