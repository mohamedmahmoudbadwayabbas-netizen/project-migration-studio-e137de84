// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mapStore, DEFAULT_ASSUMPTIONS } from '../../engine/retail/store-mapper.js';
import { partnerOptions } from '../../engine/retail/options.js';

const rows = [
  { id: 'a', name: 'حليب', category: 'ألبان', price: 40, stock: 80, soldUnits: 10 },
  { id: 'b', name: 'زيت', category: 'بقالة', price: 100, stock: 20, soldUnits: 0 },
];

describe('store mapper', () => {
  it('flags demand as assumed when sales history is thin', () => {
    const { scenario, facts } = mapStore('x', rows, { count: 3, days: 25 }, DEFAULT_ASSUMPTIONS);
    expect(facts.find((f) => f.field === 'معدل البيع')?.source).toBe('assumed');
    expect(scenario.skus[0]!.dailyDemand).toBe(4); // 80 stock / 20 cover days
  });
  it('uses measured sales once there are enough orders', () => {
    const { scenario, facts } = mapStore('x', rows, { count: 40, days: 10 }, DEFAULT_ASSUMPTIONS);
    expect(facts.find((f) => f.field === 'معدل البيع')?.source).toBe('measured');
    expect(scenario.skus[0]!.dailyDemand).toBe(1);
  });
  it('derives cost from the owner-confirmed ratio', () => {
    const { scenario } = mapStore('x', rows, { count: 0, days: 0 }, { ...DEFAULT_ASSUMPTIONS, costRatio: 0.5 });
    expect(scenario.skus[1]!.cost).toBe(50);
  });
});

describe('partner options', () => {
  it('safe option never spends more than half the cash and keeps the rest as reserve', async () => {
    const { scenario } = mapStore('x', rows, { count: 0, days: 0 }, { ...DEFAULT_ASSUMPTIONS, cash: 3000, leadTimeDays: 1 });
    const opts = await partnerOptions(scenario);
    const safe = opts.find((o) => o.key === 'safe')!;
    expect(safe.spend).toBeLessThanOrEqual(1500);
    expect(safe.reserve).toBeCloseTo(3000 - safe.spend);
    expect(opts.find((o) => o.key === 'max')!.spend).toBeLessThanOrEqual(3000);
  });
});
