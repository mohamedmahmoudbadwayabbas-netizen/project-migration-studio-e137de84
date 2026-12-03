import type { RetailScenario } from './types.js';

export type ProvenanceSource = 'measured' | 'merchant_input' | 'assumed' | 'missing';

export interface ProductSupplyParam {
  productId: string;
  costPrice?: number | null;
  supplierName?: string | null;
  leadTimeDays?: number | null;
  moq?: number | null;
  shelfLifeDays?: number | null;
  source: 'measured' | 'merchant_input' | 'assumed';
  confidence: number;
  updatedAt?: string;
}

/** Raw product row as read from a store database or unified ingestion layer. */
export interface StoreProductRow {
  id: string;
  name: string;
  category: string;
  price: number;
  /** Legacy or secondary stock column. */
  stock?: number | null;
  /** Primary stock column (takes precedence when non-null). */
  stockQuantity?: number | null;
  /** Units sold in the observed window (excluding cancelled/test orders). */
  soldUnits: number;
  /** Days inside the observed window where stock was 0 (excluded from demand denominator). */
  stockoutDays?: number;
  /** Optional merchant-confirmed daily demand when sales history is insufficient. */
  merchantDailyDemand?: number | null;
  /** Optional product-level supply parameters from product_supply_params. */
  supplyParams?: ProductSupplyParam | null;
}

/** Values the owner confirms or edits; never invented silently. */
export interface StoreAssumptions {
  cash: number;
  /** Purchase cost as a share of selling price, used only when product_supply_params has no cost. */
  costRatio: number;
  /** Days of observation window (default 28). */
  coverDays: number;
  leadTimeDays: number;
}

export const DEFAULT_ASSUMPTIONS: StoreAssumptions = { cash: 50000, costRatio: 0.78, coverDays: 28, leadTimeDays: 3 };

export interface DataFact {
  field: string;
  source: ProvenanceSource;
  detail: string;
}

/** Minimum orders before observed sales are considered statistically sufficient. */
export const MIN_ORDERS_FOR_DEMAND = 30;
export const MISSING_DEMAND_MESSAGE = 'بيانات غير كافية — أحتاج متوسط بيعك اليومي';

/**
 * Unifies stock reading from stock_quantity / stock without rounding decimal quantities (e.g. kg).
 */
export function resolveUnifiedStock(row: Pick<StoreProductRow, 'stock' | 'stockQuantity'>): {
  value: number;
  conflict: boolean;
} {
  const qPrimary = row.stockQuantity;
  const qSecondary = row.stock;
  const hasPrimary = qPrimary !== undefined && qPrimary !== null && Number.isFinite(Number(qPrimary));
  const hasSecondary = qSecondary !== undefined && qSecondary !== null && Number.isFinite(Number(qSecondary));

  if (hasPrimary && hasSecondary) {
    const pVal = Math.max(0, Number(qPrimary));
    const sVal = Math.max(0, Number(qSecondary));
    return { value: pVal, conflict: Math.abs(pVal - sVal) > 1e-6 };
  }
  if (hasPrimary) return { value: Math.max(0, Number(qPrimary)), conflict: false };
  if (hasSecondary) return { value: Math.max(0, Number(qSecondary)), conflict: false };
  return { value: 0, conflict: false };
}

/**
 * Computes actual daily demand with stockout censoring (excluding days with 0 stock from the denominator).
 * Never derives demand circularly from current stock (stock / 20 is strictly forbidden).
 */
export function computeActualDailyDemand(input: {
  soldUnits: number;
  windowDays: number;
  stockoutDays: number;
  ordersCount: number;
  merchantDailyDemand?: number | null | undefined;
}): { dailyDemand: number; status: 'measured' | 'merchant_input' | 'missing'; inStockDays: number } {
  const inStockDays = Math.max(0, input.windowDays - Math.max(0, input.stockoutDays));
  if (input.ordersCount >= MIN_ORDERS_FOR_DEMAND && inStockDays > 0) {
    return {
      dailyDemand: Math.round((Math.max(0, input.soldUnits) / inStockDays) * 100) / 100,
      status: 'measured',
      inStockDays,
    };
  }
  if (
    input.merchantDailyDemand !== undefined &&
    input.merchantDailyDemand !== null &&
    Number.isFinite(input.merchantDailyDemand) &&
    input.merchantDailyDemand >= 0
  ) {
    return {
      dailyDemand: Math.round(input.merchantDailyDemand * 100) / 100,
      status: 'merchant_input',
      inStockDays,
    };
  }
  return { dailyDemand: 0, status: 'missing', inStockDays };
}

export function mapStore(
  storeName: string,
  rows: StoreProductRow[],
  orders: { count: number; days: number },
  a: StoreAssumptions,
): { scenario: RetailScenario; facts: DataFact[] } {
  const priced = rows.filter((r) => r.price > 0);
  let stockConflicts = 0;
  let measuredDemandCount = 0;
  let merchantDemandCount = 0;
  let missingDemandCount = 0;
  let measuredCostCount = 0;
  let realSupplierCount = 0;

  const skus = priced.map((r) => {
    const unified = resolveUnifiedStock(r);
    if (unified.conflict) stockConflicts += 1;

    const demand = computeActualDailyDemand({
      soldUnits: r.soldUnits,
      windowDays: orders.days,
      stockoutDays: r.stockoutDays ?? 0,
      ordersCount: orders.count,
      merchantDailyDemand: r.merchantDailyDemand,
    });
    if (demand.status === 'measured') measuredDemandCount += 1;
    else if (demand.status === 'merchant_input') merchantDemandCount += 1;
    else missingDemandCount += 1;

    const sp = r.supplyParams;
    const hasRealCost = sp?.costPrice !== undefined && sp.costPrice !== null && sp.costPrice > 0;
    if (hasRealCost) measuredCostCount += 1;

    const hasRealSupplier = Boolean(sp?.supplierName && sp.supplierName.trim().length > 0);
    if (hasRealSupplier) realSupplierCount += 1;

    const shelfLifeDays = sp?.shelfLifeDays ?? undefined;

    return {
      id: r.id.slice(0, 60),
      name: r.name.slice(0, 120),
      category: r.category.slice(0, 60),
      supplier: hasRealSupplier ? sp!.supplierName!.trim().slice(0, 80) : 'غير محدد',
      price: r.price,
      cost: hasRealCost ? sp!.costPrice! : Math.max(0.01, Math.round(r.price * a.costRatio * 100) / 100),
      stock: unified.value,
      dailyDemand: demand.dailyDemand,
      demandStatus: demand.status,
      leadTimeDays: sp?.leadTimeDays ?? a.leadTimeDays,
      moq: sp?.moq ?? 0,
      volume: 1,
      ...(shelfLifeDays !== undefined && shelfLifeDays > 0 ? { shelfLifeDays } : {}),
    };
  });

  const warehouseCapacity = Math.max(1, skus.reduce((t, s) => t + s.stock, 0) * 3);
  const holdingRatePerMonth = 0.03;

  const facts: DataFact[] = [
    { field: 'المنتجات والأسعار', source: 'measured', detail: `${priced.length} منتج بسعر بيع من قاعدة المتجر` },
    {
      field: 'المخزون الموحد',
      source: 'measured',
      detail:
        stockConflicts > 0
          ? `تم توحيد المخزون مع الاحتفاظ بالكسور العشرية (رُصد تضارب بين stock وstock_quantity في ${stockConflicts} صنف وتم اعتماد stock_quantity)`
          : 'الكميات الحالية موحدة بدقة دون تقريب الكسور العشرية',
    },
    measuredDemandCount > 0 && missingDemandCount === 0
      ? {
          field: 'معدل البيع الفعلي',
          source: 'measured',
          detail: `محسوب من ${orders.count} طلب مكتمل خلال ${orders.days} يومًا بعد استبعاد أيام النفاد (Stockout Censoring)`,
        }
      : {
          field: 'معدل البيع الفعلي',
          source: missingDemandCount > 0 ? 'missing' : 'merchant_input',
          detail:
            missingDemandCount > 0
              ? `${MISSING_DEMAND_MESSAGE} (${missingDemandCount} صنف بدون تاريخ مبيعات كافٍ — مستبعد من الشراء التلقائي؛ ${merchantDemandCount} بإدخال التاجر)`
              : `تم الاعتماد على متوسط البيع المدخل من التاجر لـ ${merchantDemandCount} صنف`,
        },
    measuredCostCount === priced.length && priced.length > 0
      ? { field: 'تكلفة الشراء', source: 'measured', detail: 'مقاسة من جدول معاملات التوريد (product_supply_params)' }
      : {
          field: 'تكلفة الشراء',
          source: measuredCostCount > 0 ? 'merchant_input' : 'assumed',
          detail: `${measuredCostCount} صنف بتكلفة موثقة و${priced.length - measuredCostCount} صنف بافتراض ${Math.round(a.costRatio * 100)}% من سعر البيع`,
        },
    {
      field: 'الموردون ومهل التوريد',
      source: realSupplierCount > 0 ? 'measured' : 'assumed',
      detail:
        realSupplierCount > 0
          ? `موردون موثقون لـ ${realSupplierCount} صنف، والباقي «غير محدد» بمهلة افتراضية ${a.leadTimeDays} أيام`
          : `لا توجد بيانات موردين مسجلة (وُسمت «غير محدد») بمهلة افتراضية ${a.leadTimeDays} أيام`,
    },
    { field: 'الكاش المتاح', source: 'assumed', detail: 'يدخله صاحب المتجر — غير موجود في قاعدة المبيعات' },
    { field: 'سعة المخزن', source: 'assumed', detail: `افتُرضت سعة إجمالية ${Math.round(warehouseCapacity)} وحدة رف (3× المخزون الحالي)` },
    { field: 'تكلفة الاحتفاظ بالمخزون', source: 'assumed', detail: `افتُرضت ${Math.round(holdingRatePerMonth * 100)}% شهريًا لرأس المال المحبوس` },
    { field: 'حجم الوحدة (Volume)', source: 'assumed', detail: 'افتُرضت وحدة مساحة واحدة (1) لكل صنف لعدم توفر أبعاد التخزين' },
    { field: 'عروض الموردين والحد الأدنى للطلب', source: 'missing', detail: 'غير مسجلة بالكامل في القاعدة؛ يُؤخذ MOQ المسجل فقط' },
  ];

  return {
    scenario: {
      storeName,
      currency: 'EGP',
      cash: a.cash,
      horizonDays: 30,
      warehouseCapacity,
      holdingRatePerMonth,
      skus,
    },
    facts,
  };
}
