import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { mapStore, type ProductSupplyParam, type StoreAssumptions, type StoreProductRow } from "@/engine/retail/store-mapper";

interface AggregatedSalesRow {
  product_id: string;
  sold_units: number;
  orders_count: number;
  stockout_days: number;
  window_days: number;
}

interface SupplyParamRow {
  product_id: string;
  cost_price: number | null;
  supplier_name: string | null;
  lead_time_days: number | null;
  moq: number | null;
  shelf_life_days: number | null;
  source: "measured" | "merchant_input" | "assumed";
  confidence: number;
  updated_at: string;
}

interface SnapshotProductEntry {
  id: string;
  name: string;
  category?: string;
  price: number;
  stock?: number;
}

/**
 * Loads live store data purely from the standalone Decision Engine Supabase tables
 * (state_snapshots, product_supply_params, retail_sales_events via aggregate_retail_sales_window).
 */
export async function loadLiveStore(a: StoreAssumptions, tenantId = "default-store") {
  const windowDays = Math.max(1, a.coverDays || 28);

  const [snapshotRes, supplyRes, rpcRes] = await Promise.all([
    supabaseAdmin
      .from("state_snapshots" as never)
      .select("snapshot_json")
      .eq("tenant_id", tenantId)
      .order("captured_at", { ascending: false })
      .limit(1),
    supabaseAdmin
      .from("product_supply_params" as never)
      .select("product_id,cost_price,supplier_name,lead_time_days,moq,shelf_life_days,source,confidence,updated_at")
      .eq("tenant_id", tenantId),
    supabaseAdmin.rpc(
      "aggregate_retail_sales_window" as never,
      { p_tenant_id: tenantId, p_window_days: windowDays } as never,
    ),
  ]);

  const supplyMap = new Map<string, ProductSupplyParam>();
  const supplyRows = (supplyRes.data ?? []) as SupplyParamRow[];
  for (const sp of supplyRows) {
    supplyMap.set(sp.product_id, {
      productId: sp.product_id,
      costPrice: sp.cost_price,
      supplierName: sp.supplier_name,
      leadTimeDays: sp.lead_time_days,
      moq: sp.moq,
      shelfLifeDays: sp.shelf_life_days,
      source: sp.source,
      confidence: sp.confidence,
      updatedAt: sp.updated_at,
    });
  }

  const sold = new Map<string, number>();
  const stockouts = new Map<string, number>();
  let totalOrdersCount = 0;

  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    const aggRows = rpcRes.data as AggregatedSalesRow[];
    for (const r of aggRows) {
      sold.set(r.product_id, Number(r.sold_units ?? 0));
      stockouts.set(r.product_id, Number(r.stockout_days ?? 0));
      totalOrdersCount = Math.max(totalOrdersCount, Number(r.orders_count ?? 0));
    }
  }

  const snapRows = (snapshotRes.data ?? []) as Array<{ snapshot_json?: { products?: SnapshotProductEntry[] } }>;
  const products = snapRows[0]?.snapshot_json?.products ?? [];

  if (products.length === 0) {
    throw new Error("لا توجد لقطة مخزون مسجلة لهذا المتجر بعد. قم بمزامنة متجرك أو رفع ملف CSV أولاً.");
  }

  const rows: StoreProductRow[] = products
    .filter((p) => Number(p.price) > 0)
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category ?? "عام",
      price: Number(p.price),
      stockQuantity: Number(p.stock ?? 0),
      soldUnits: sold.get(p.id) ?? 0,
      stockoutDays: stockouts.get(p.id) ?? 0,
      supplyParams: supplyMap.get(p.id) ?? null,
    }));

  if (rows.length === 0) {
    throw new Error("لا توجد منتجات نشطة مسعّرة في لقطة المتجر الحالية.");
  }

  return mapStore("متجر متصل — Live Store", rows, { count: totalOrdersCount, days: windowDays }, a);
}
