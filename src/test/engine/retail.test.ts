// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { auditRetailPlan } from '../../engine/auditor.js';
import { applyChanges } from '../../engine/retail/copilot.js';
import { DEMO_STORE } from '../../engine/retail/demo-store.js';
import { analyzeFifoBatches, computeSafetyStock, optimizeRetail } from '../../engine/retail/optimizer.js';
import { RetailScenarioSchema, type RetailScenario } from '../../engine/retail/types.js';

const base = (over: Partial<RetailScenario> = {}): RetailScenario => ({ ...structuredClone(DEMO_STORE), ...over });

describe('retail optimizer', () => {
  it('never spends more than the available cash', async () => {
    const sc = base({ cash: 50000 });
    const plan = await optimizeRetail(sc);
    expect(plan.spend).toBeLessThanOrEqual(50000);
    auditRetailPlan(sc, plan);
  });

  it('respects supplier minimum order quantities', async () => {
    const sc = base();
    const plan = await optimizeRetail(sc);
    for (const p of plan.skus) {
      const moq = sc.skus.find((s) => s.id === p.id)!.moq;
      if (p.orderQty > 0) expect(p.orderQty).toBeGreaterThanOrEqual(moq);
    }
    auditRetailPlan(sc, plan);
  });

  it('does not reorder a product whose stock already covers the window', async () => {
    const plan = await optimizeRetail(base());
    expect(plan.skus.find((s) => s.id === 'EB-X')!.orderQty).toBe(0);
  });

  it('rejects a bulk discount that ties up cash in a slow mover even with abundant cash', async () => {
    const plan = await optimizeRetail(base({ cash: 2_000_000 }));
    expect(plan.decisions.find((d) => d.id === 'offer_CB-TC')!.kind).toBe('reject_offer');
  });

  it('is deterministic for the same inputs', async () => {
    const a = await optimizeRetail(base());
    const b = await optimizeRetail(base());
    expect(a.netProfit).toBe(b.netProfit);
  });

  it('more cash never lowers the optimal profit', async () => {
    const a = await optimizeRetail(base({ cash: 100000 }));
    const b = await optimizeRetail(applyChanges(base({ cash: 100000 }), [{ type: 'cash_delta', amount: 200000 }]));
    expect(b.netProfit).toBeGreaterThanOrEqual(a.netProfit);
  });

  it('flags overstocked items as clearance candidates', async () => {
    const plan = await optimizeRetail(base());
    expect(plan.decisions.some((d) => d.id === 'clear_EB-X')).toBe(true);
  });

  it('reports stockoutDay = 4 before lead time even when stock + orderQty >= demand', async () => {
    const sc = base({
      cash: 1_000_000,
      horizonDays: 30,
      skus: [
        {
          id: 'LEAD-GAP',
          name: 'سماعة اختبار',
          category: 'سماعات',
          supplier: 'مورد',
          price: 200,
          cost: 100,
          stock: 25,
          dailyDemand: 6,
          leadTimeDays: 12,
          moq: 200,
          volume: 1,
        },
      ],
    });
    const plan = await optimizeRetail(sc);
    const sku = plan.skus[0]!;
    expect(sku.orderQty).toBeGreaterThanOrEqual(200);
    expect(sku.stockoutDay).toBe(4);
    auditRetailPlan(sc, plan);
  });

  it('never emits Infinity when dailyDemand is 0 and uses لا يوجد طلب instead', async () => {
    const sc = base({
      skus: [
        {
          id: 'ZERO-DEMAND',
          name: 'صنف راكد تمامًا',
          category: 'عام',
          supplier: 'مورد',
          price: 100,
          cost: 50,
          stock: 20,
          dailyDemand: 0,
          leadTimeDays: 5,
          moq: 0,
          volume: 1,
        },
      ],
    });
    const plan = await optimizeRetail(sc);
    for (const d of plan.decisions) {
      expect(d.title).not.toContain('Infinity');
      expect(d.detail).not.toContain('Infinity');
    }
    const clearance = plan.decisions.find((d) => d.id === 'clear_ZERO-DEMAND');
    expect(clearance?.detail).toContain('لا يوجد طلب');
  });

  it('rejects duplicate SKU ids in RetailScenarioSchema', () => {
    const first = DEMO_STORE.skus[0]!;
    const dup = base({ skus: [first, { ...first }] });
    expect(() => RetailScenarioSchema.parse(dup)).toThrow();
  });

  it('computes dynamic safety stock from service level and demand uncertainty', () => {
    const sku = {
      ...DEMO_STORE.skus[0]!,
      demandScenarios: { pessimistic: 20, base: 28, optimistic: 36 },
    };
    const safeSS = computeSafetyStock(sku, 'safe');
    const maxSS = computeSafetyStock(sku, 'max');
    expect(safeSS).toBeGreaterThan(maxSS);
    expect(safeSS).toBeGreaterThan(0);
  });

  it('generates expiry_markdown decisions for expiring FIFO batches and respects shelfLifeDays cap', async () => {
    const sc = base({
      cash: 500000,
      horizonDays: 30,
      skus: [
        {
          id: 'MILK-1L',
          name: 'حليب طازج',
          category: 'ألبان',
          supplier: 'المراعي',
          price: 60,
          cost: 40,
          stock: 50,
          dailyDemand: 5,
          leadTimeDays: 2,
          moq: 0,
          volume: 1,
          shelfLifeDays: 10,
          batches: [
            { batchId: 'B1', quantity: 30, expiresInDays: 4 },
            { batchId: 'B2', quantity: 20, expiresInDays: 9 },
          ],
        },
      ],
    });

    const fifo = analyzeFifoBatches(sc.skus[0]!, 5);
    expect(fifo.wasteUnits).toBeGreaterThan(0);

    const plan = await optimizeRetail(sc);
    expect(plan.totalWasteCost).toBeGreaterThan(0);
    expect(plan.decisions.some((d) => d.kind === 'expiry_markdown' && d.skuId === 'MILK-1L')).toBe(true);
    expect(plan.skus[0]!.orderQty).toBeLessThanOrEqual(5 * 10);
    auditRetailPlan(sc, plan);
  });
});
