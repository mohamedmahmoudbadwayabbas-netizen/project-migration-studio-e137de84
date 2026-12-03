// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { optimizeRetail } from '../../engine/retail/optimizer.js';
import {
  DEFAULT_ASSUMPTIONS,
  MISSING_DEMAND_MESSAGE,
  computeActualDailyDemand,
  mapStore,
  resolveUnifiedStock,
} from '../../engine/retail/store-mapper.js';
import {
  applyColumnMapping,
  confirmColumnMapping,
  detectInventoryFindings,
  proposeColumnMapping,
} from '../../engine/retail/schema-mapper.js';

describe('Phase 2: Data Integrity & Stockout Censoring', () => {
  it('excludes stockout days from the daily demand denominator (Stockout Censoring)', () => {
    // 100 units sold over 28 days, but product was out of stock for 8 days => 20 in-stock days => 5/day
    const res = computeActualDailyDemand({
      soldUnits: 100,
      windowDays: 28,
      stockoutDays: 8,
      ordersCount: 45,
    });
    expect(res.status).toBe('measured');
    expect(res.inStockDays).toBe(20);
    expect(res.dailyDemand).toBe(5);
  });

  it('refuses circular stock/20 demand when sales history is insufficient and excludes SKU from auto-buy', async () => {
    const { scenario, facts } = mapStore(
      'متجر اختبار',
      [{ id: 'sku-thin', name: 'قهوة عربية', category: 'مشروبات', price: 200, stockQuantity: 2.5, stock: 1, soldUnits: 2 }],
      { count: 4, days: 28 },
      DEFAULT_ASSUMPTIONS,
    );

    const sku = scenario.skus[0]!;
    expect(sku.stock).toBe(2.5); // fractional kg preserved
    expect(sku.dailyDemand).toBe(0);
    expect(sku.demandStatus).toBe('missing');
    expect(sku.supplier).toBe('غير محدد'); // never category

    expect(facts.some((f) => f.field === 'سعة المخزن' && f.source === 'assumed')).toBe(true);
    expect(facts.some((f) => f.field === 'تكلفة الاحتفاظ بالمخزون' && f.source === 'assumed')).toBe(true);
    expect(facts.some((f) => f.field === 'حجم الوحدة (Volume)' && f.source === 'assumed')).toBe(true);

    const plan = await optimizeRetail(scenario);
    expect(plan.skus[0]!.orderQty).toBe(0);
    const missingDec = plan.decisions.find((d) => d.id === 'missing_sku-thin');
    expect(missingDec?.kind).toBe('missing_data');
    expect(missingDec?.title).toContain(MISSING_DEMAND_MESSAGE);
  });

  it('unifies stock_quantity over stock and detects conflicts without rounding decimals', () => {
    const u1 = resolveUnifiedStock({ stockQuantity: 12.75, stock: 10 });
    expect(u1.value).toBe(12.75);
    expect(u1.conflict).toBe(true);

    const u2 = resolveUnifiedStock({ stockQuantity: null, stock: 3.5 });
    expect(u2.value).toBe(3.5);
    expect(u2.conflict).toBe(false);
  });
});

describe('Phase 2: AI Schema Mapper & Contradiction Findings Detector', () => {
  it('detects NEGATIVE_STOCK, PRICE_BELOW_COST, and SALES_EXCEED_STOCK findings', () => {
    const findings = detectInventoryFindings([
      { id: '1', name: 'بن', category: 'عام', supplier: 'غير محدد', price: 100, cost: 120, stock: -3, soldUnits: 5, inboundUnits: 0 },
      { id: '2', name: 'شاي', category: 'عام', supplier: 'غير محدد', price: 50, cost: 30, stock: 4, soldUnits: 12, inboundUnits: 0 },
    ]);

    expect(findings.some((f) => f.code === 'NEGATIVE_STOCK' && f.skuId === '1')).toBe(true);
    expect(findings.some((f) => f.code === 'PRICE_BELOW_COST' && f.skuId === '1')).toBe(true);
    expect(findings.some((f) => f.code === 'SALES_EXCEED_STOCK' && f.skuId === '2')).toBe(true);
  });

  it('validates AI Schema Mapper output with strict Zod and returns pending_confirmation proposal', async () => {
    const mockLlm = {
      completeJson: async (_sys: string, _user: string, opts?: { temperature?: number }) => {
        expect(opts?.temperature).toBe(0);
        return {
          mappings: [
            { targetField: 'id', sourceColumn: 'الكود', unitMultiplier: 1, normalizedUnit: 'piece', confidence: 0.99 },
            { targetField: 'name', sourceColumn: 'اسم الصنف', unitMultiplier: 1, normalizedUnit: 'piece', confidence: 0.98 },
            { targetField: 'stock', sourceColumn: 'الكمية الموجودة (جم)', unitMultiplier: 0.001, normalizedUnit: 'kg', confidence: 0.95 },
            { targetField: 'price', sourceColumn: 'سعر البيع', unitMultiplier: 1, normalizedUnit: 'currency', confidence: 0.97 },
            { targetField: 'cost', sourceColumn: 'سعر الجملة', unitMultiplier: 1, normalizedUnit: 'currency', confidence: 0.96 },
          ],
          unmappedColumns: [],
          notes: 'تم تحويل الجرام إلى كيلوجرام',
        };
      },
      completeText: async () => '',
    };

    const columns = ['الكود', 'اسم الصنف', 'الكمية الموجودة (جم)', 'سعر البيع', 'سعر الجملة'];
    const sampleRows = [
      { الكود: 'COF-1', 'اسم الصنف': 'بن برازيلي', 'الكمية الموجودة (جم)': '2500', 'سعر البيع': 400, 'سعر الجملة': 450 },
    ];

    const proposal = await proposeColumnMapping(mockLlm, columns, sampleRows);
    expect(proposal.status).toBe('pending_confirmation');
    expect(proposal.findings.some((f) => f.code === 'PRICE_BELOW_COST')).toBe(true);

    const confirmed = confirmColumnMapping('tenant-1', proposal);
    expect(confirmed.status).toBe('confirmed');

    const deterministicRows = applyColumnMapping(confirmed.mappings, sampleRows);
    expect(deterministicRows[0]!.stock).toBe(2.5);
  });
});
