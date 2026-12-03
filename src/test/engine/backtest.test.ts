// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { BacktestReportSchema, runWalkForwardBacktest } from '../../engine/retail/backtest.js';

describe('Phase 4: True Walk-Forward Historical Backtesting', () => {
  it('enforces strict point-in-time isolation (No Future Leakage)', async () => {
    const baseSales = Array.from({ length: 42 }, (_, i) => (i < 28 ? 5 : 5));
    const futureSpikedSales = Array.from({ length: 42 }, (_, i) => (i < 35 ? 5 : 100));

    const common = {
      storeName: 'متجر العزل الزمني',
      initialCashEgp: 50000,
      warehouseCapacity: 5000,
      lookbackDays: 28,
      warmupDays: 28,
      stepDays: 7,
      horizonDays: 14,
    };

    const r1 = await runWalkForwardBacktest({
      ...common,
      skus: [
        {
          id: 'SKU-1',
          name: 'شاحن سريع',
          price: 200,
          cost: 100,
          initialStock: 15,
          leadTimeDays: 3,
          moq: 0,
          volume: 1,
          dailySales: baseSales,
        },
      ],
    });

    const r2 = await runWalkForwardBacktest({
      ...common,
      skus: [
        {
          id: 'SKU-1',
          name: 'شاحن سريع',
          price: 200,
          cost: 100,
          initialStock: 15,
          leadTimeDays: 3,
          moq: 0,
          volume: 1,
          dailySales: futureSpikedSales,
        },
      ],
    });

    // Week 1 (days 28..34) sees identical past [0..27] and identical actual sales [28..34],
    // so changing week 2 (days 35..41) MUST NOT change week 1 decisions or outcomes at all!
    expect(r1.weeklySeries[0]).toEqual(r2.weeklySeries[0]);
  });

  it('never allows cash to go negative and enforces leadTimeDays delivery delay', async () => {
    const sales = Array.from({ length: 42 }, () => 10);
    const report = await runWalkForwardBacktest({
      initialCashEgp: 500, // very tight cash
      warehouseCapacity: 5000,
      lookbackDays: 14,
      warmupDays: 14,
      stepDays: 7,
      horizonDays: 14,
      skus: [
        {
          id: 'TIGHT-1',
          name: 'منتج عالي التكلفة',
          price: 150,
          cost: 100,
          initialStock: 0,
          leadTimeDays: 5, // cannot arrive on day 0..4
          moq: 10, // costs 1000 > 500 initial cash
          volume: 1,
          dailySales: sales,
        },
      ],
    });

    expect(report.engine.endingCashEgp).toBeGreaterThanOrEqual(0);
    expect(report.baseline.endingCashEgp).toBeGreaterThanOrEqual(0);
    // With initialStock=0 and cash < MOQ*cost, week 1 must suffer stockouts (no instant free arrival)
    expect(report.weeklySeries[0]!.engineStockoutDays).toBe(7);
  });

  it('outperforms Reorder Point baseline over 12 weeks with fast movers and perishables under same budget', async () => {
    // 28 warmup days + 84 replay days (12 weeks) = 112 days
    const fastSales = Array.from({ length: 112 }, (_, d) => 12 + (d % 5));
    const perishableSales = Array.from({ length: 112 }, () => 3);

    const report = await runWalkForwardBacktest({
      storeName: 'متجر 12 أسبوعًا',
      initialCashEgp: 15000, // constrained working capital favors engine allocation
      warehouseCapacity: 5000,
      lookbackDays: 28,
      warmupDays: 28,
      stepDays: 7,
      horizonDays: 14,
      serviceLevel: 'balanced',
      skus: [
        {
          id: 'FAST-HIGH-MARGIN',
          name: 'سماعة سريعة الدوران',
          price: 300,
          cost: 120,
          initialStock: 20,
          leadTimeDays: 3,
          moq: 10,
          volume: 1,
          dailySales: fastSales,
        },
        {
          id: 'PERISH-LOW-MARGIN',
          name: 'منتج سريع التلف',
          price: 110,
          cost: 90,
          initialStock: 10,
          leadTimeDays: 2,
          moq: 5,
          volume: 1,
          shelfLifeDays: 6,
          dailySales: perishableSales,
        },
      ],
    });

    BacktestReportSchema.parse(report);
    expect(report.weeksSimulated).toBe(12);
    expect(report.weeklySeries).toHaveLength(12);
    expect(report.engine.netProfitEgp).toBeGreaterThanOrEqual(report.baseline.netProfitEgp);
    expect(report.engine.totalStockoutDays).toBeLessThanOrEqual(report.baseline.totalStockoutDays);
  });
});
