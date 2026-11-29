// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { optimizeRetail } from '../../engine/retail/optimizer.js';
import { applyChanges } from '../../engine/retail/copilot.js';
import { DEMO_STORE } from '../../engine/retail/demo-store.js';
import type { RetailScenario } from '../../engine/retail/types.js';

const base = (over: Partial<RetailScenario> = {}): RetailScenario => ({ ...structuredClone(DEMO_STORE), ...over });

describe('retail optimizer', () => {
  it('never spends more than the available cash', async () => {
    const plan = await optimizeRetail(base({ cash: 50000 }));
    expect(plan.spend).toBeLessThanOrEqual(50000);
  });

  it('respects supplier minimum order quantities', async () => {
    const sc = base();
    const plan = await optimizeRetail(sc);
    for (const p of plan.skus) {
      const moq = sc.skus.find((s) => s.id === p.id)!.moq;
      if (p.orderQty > 0) expect(p.orderQty).toBeGreaterThanOrEqual(moq);
    }
  });

  it('does not reorder a product whose stock already covers the window', async () => {
    const plan = await optimizeRetail(base());
    expect(plan.skus.find((s) => s.id === 'EB-X')!.orderQty).toBe(0);
  });

  it('rejects a bulk discount that ties up cash in a slow mover', async () => {
    const plan = await optimizeRetail(base());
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
});
