import type { RetailScenario } from './types.js';

/** Raw product row as read from a store database (already field-mapped). */
export interface StoreProductRow {
  id: string;
  name: string;
  category: string;
  price: number;
  stock: number;
  /** Units sold in the observed window (from order lines). */
  soldUnits: number;
}

/** Values the owner confirms or edits; never invented silently. */
export interface StoreAssumptions {
  cash: number;
  /** Purchase cost as a share of selling price, used only when the store has no cost field. */
  costRatio: number;
  /** Days the current stock is assumed to last, used only when sales history is too thin. */
  coverDays: number;
  leadTimeDays: number;
}

export const DEFAULT_ASSUMPTIONS: StoreAssumptions = { cash: 50000, costRatio: 0.78, coverDays: 20, leadTimeDays: 3 };

export interface DataFact {
  field: string;
  source: 'measured' | 'assumed' | 'missing';
  detail: string;
}

/** Minimum orders before observed sales replace the cover-days assumption for demand. */
export const MIN_ORDERS_FOR_DEMAND = 30;

export function mapStore(
  storeName: string,
  rows: StoreProductRow[],
  orders: { count: number; days: number },
  a: StoreAssumptions,
): { scenario: RetailScenario; facts: DataFact[] } {
  const useSales = orders.count >= MIN_ORDERS_FOR_DEMAND && orders.days > 0;
  const priced = rows.filter((r) => r.price > 0);
  const skus = priced.map((r) => ({
    id: r.id.slice(0, 60),
    name: r.name.slice(0, 120),
    category: r.category.slice(0, 60),
    supplier: r.category.slice(0, 80),
    price: r.price,
    cost: Math.max(0.01, Math.round(r.price * a.costRatio * 100) / 100),
    stock: Math.max(0, Math.floor(r.stock)),
    dailyDemand: useSales
      ? Math.round((r.soldUnits / orders.days) * 100) / 100
      : Math.round((Math.max(r.stock, 1) / a.coverDays) * 100) / 100,
    leadTimeDays: a.leadTimeDays,
    moq: 0,
    volume: 1,
  }));
  const facts: DataFact[] = [
    { field: 'المنتجات والأسعار', source: 'measured', detail: `${priced.length} منتج بسعر بيع من قاعدة المتجر` },
    { field: 'المخزون', source: 'measured', detail: 'الكميات الحالية من قاعدة المتجر' },
    useSales
      ? { field: 'معدل البيع', source: 'measured', detail: `من ${orders.count} طلب خلال ${orders.days} يوم` }
      : { field: 'معدل البيع', source: 'assumed', detail: `سجل المبيعات ${orders.count} طلبات فقط — غير كافٍ. افترضنا أن المخزون الحالي يكفي ${a.coverDays} يومًا` },
    { field: 'تكلفة الشراء', source: 'assumed', detail: `لا يوجد حقل تكلفة. افترضنا ${Math.round(a.costRatio * 100)}% من سعر البيع` },
    { field: 'مهلة المورد', source: 'assumed', detail: `لا توجد بيانات موردين. افترضنا ${a.leadTimeDays} أيام لكل المنتجات` },
    { field: 'الكاش المتاح', source: 'assumed', detail: 'يدخله صاحب المتجر — غير موجود في القاعدة' },
    { field: 'عروض الموردين والحد الأدنى للطلب', source: 'missing', detail: 'غير مسجلة؛ لا تدخل في الحساب' },
  ];
  return {
    scenario: {
      storeName,
      currency: 'EGP',
      cash: a.cash,
      horizonDays: 30,
      warehouseCapacity: Math.max(1, skus.reduce((t, s) => t + s.stock, 0) * 3),
      holdingRatePerMonth: 0.03,
      skus,
    },
    facts,
  };
}
