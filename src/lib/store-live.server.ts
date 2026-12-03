import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { mapStore, type StoreAssumptions, type StoreProductRow } from "@/engine/retail/store-mapper";

export async function loadLiveStore(a: StoreAssumptions) {
  const [{ data: products, error }, { data: lines }, { data: orders }] = await Promise.all([
    supabaseAdmin.from("products").select("id,name,name_ar,price,stock,stock_quantity,is_active,categories(name,name_ar)").eq("is_active", true).limit(300),
    supabaseAdmin.from("order_items").select("product_id,quantity").limit(1000),
    supabaseAdmin.from("orders").select("created_at").limit(1000),
  ]);
  if (error || !products) {
    console.error("live store read failed", error);
    throw new Error("تعذّر قراءة بيانات المتجر");
  }
  const sold = new Map<string, number>();
  for (const l of lines ?? []) if (l.product_id) sold.set(l.product_id, (sold.get(l.product_id) ?? 0) + l.quantity);
  const times = (orders ?? []).map((o) => (o.created_at ? Date.parse(o.created_at) : NaN)).filter(Number.isFinite);
  const days = times.length ? Math.max(1, Math.round((Date.now() - Math.min(...times)) / 86400000)) : 0;
  const rows: StoreProductRow[] = products
    .filter((p) => Number(p.price) > 0)
    .map((p) => {
      const cat = p.categories as { name: string; name_ar: string | null } | null;
      return {
        id: p.id,
        name: p.name_ar ?? p.name,
        category: cat?.name_ar ?? cat?.name ?? "عام",
        price: Number(p.price),
        stock: Number(p.stock_quantity ?? p.stock ?? 0),
        soldUnits: sold.get(p.id) ?? 0,
      };
    });
  if (rows.length === 0) {
    throw new Error("لا توجد منتجات نشطة مسعّرة في قاعدة المتجر حاليًا.");
  }
  return mapStore("متجر الوادي — بيانات حقيقية", rows, { count: times.length, days }, a);
}
