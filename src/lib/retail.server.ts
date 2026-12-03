import { ensureHighsWasm } from "@/engine/highs-wasm.server";
import { GatewayLLMProvider } from "@/engine/gateway-llm-provider";
import { optimizeRetail } from "@/engine/retail/optimizer";
import { applyChanges, explain, parseIntent, planFacts, UnknownSkuError, type ScenarioChange } from "@/engine/retail/copilot";
import type { RetailPlan, RetailScenario } from "@/engine/retail/types";

export async function runOptimize(sc: RetailScenario): Promise<RetailPlan> {
  await ensureHighsWasm();
  return optimizeRetail(sc);
}

export interface AskResult {
  reply: string;
  changes: ScenarioChange[];
  scenario: RetailScenario | null;
  plan: RetailPlan | null;
  profitDelta: number | null;
  error?: string;
}

function parseArabicAmount(text: string): number | null {
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*(ألف|الف|k|مليون|m)?/i);
  if (!m?.[1]) return null;
  const base = Number(m[1].replace(",", "."));
  if (!Number.isFinite(base)) return null;
  const unit = (m[2] ?? "").toLowerCase();
  if (unit === "ألف" || unit === "الف" || unit === "k") return base * 1000;
  if (unit === "مليون" || unit === "m") return base * 1_000_000;
  return base;
}

function fallbackIntent(sc: RetailScenario, message: string): { kind: "what_if" | "question"; changes: ScenarioChange[] } {
  const normalized = message.trim();
  if (/(زيادة|اضاف|إضاف|زود|معايا.*زيادة|extra|add)/i.test(normalized)) {
    const amt = parseArabicAmount(normalized);
    if (amt && amt > 0) return { kind: "what_if", changes: [{ type: "cash_delta", amount: amt }] };
  }
  if (/(نقص|اقل|أقل|قلل|خصم من الكاش)/i.test(normalized)) {
    const amt = parseArabicAmount(normalized);
    if (amt && amt > 0) return { kind: "what_if", changes: [{ type: "cash_delta", amount: -amt }] };
  }
  if (/(تأخر|هيتأخر|يتأخر|تأخير|مهلة|delay)/i.test(normalized)) {
    const daysMatch = normalized.match(/(\d+)\s*(?:يوم|أيام|ايام|days?)?/i);
    const days = daysMatch?.[1] ? Number(daysMatch[1]) : 0;
    if (days > 0) {
      const matched = sc.skus.filter((s) => normalized.includes(s.supplier) || normalized.includes(s.name));
      const targets = matched.length > 0 ? matched : sc.skus.slice(0, 3);
      return { kind: "what_if", changes: targets.map((s) => ({ type: "lead_time_delta", sku_id: s.id, days })) };
    }
  }
  return { kind: "question", changes: [] };
}

function fallbackExplain(sc: RetailScenario, plan: RetailPlan, delta: number | null): string {
  const cur = sc.currency === "EGP" ? "ج.م" : sc.currency;
  const fmt = (n: number) => `${Math.round(n).toLocaleString("en-US")} ${cur}`;
  const lines = [
    `• صافي الربح المتوقع بالخطة المثلى: ${fmt(plan.netProfit)}`,
    `• إجمالي الإنفاق الموصى به: ${fmt(plan.spend)} من أصل ${fmt(sc.cash)} (يتبقى ${fmt(plan.cashLeft)})`,
  ];
  if (delta !== null) {
    lines.push(`• صافي الأثر على الربح بعد التعديل: ${delta >= 0 ? "+" : "−"}${fmt(Math.abs(delta))}`);
  }
  const topOrders = plan.skus.filter((s) => s.orderQty > 0).slice(0, 3);
  if (topOrders.length > 0) {
    const names = topOrders
      .map((o) => {
        const sku = sc.skus.find((s) => s.id === o.id);
        return sku ? `${sku.name} (${o.orderQty} قطعة)` : "";
      })
      .filter(Boolean)
      .join("، ");
    lines.push(`• أهم أوامر الشراء: ${names}`);
  }
  return lines.join("\n");
}

export async function runAsk(sc: RetailScenario, message: string): Promise<AskResult> {
  await ensureHighsWasm();
  const llm = new GatewayLLMProvider();
  const current = await optimizeRetail(sc);
  let intent: { kind: "what_if" | "question"; changes: ScenarioChange[] };
  let llmAvailable = true;
  try {
    intent = await parseIntent(llm, sc, message);
  } catch (err) {
    console.error("retail intent failed, using deterministic fallback", err);
    llmAvailable = false;
    intent = fallbackIntent(sc, message);
  }
  try {
    if (intent.kind === "what_if" && intent.changes.length > 0) {
      const next = applyChanges(sc, intent.changes);
      const plan = await optimizeRetail(next);
      const delta = plan.netProfit - current.netProfit;
      const reply = llmAvailable
        ? await explain(llm, message, { before: planFacts(sc, current), after: planFacts(next, plan), profitDelta: delta }).catch(() => fallbackExplain(next, plan, delta))
        : fallbackExplain(next, plan, delta);
      return { reply, changes: intent.changes, scenario: next, plan, profitDelta: delta };
    }
    const reply = llmAvailable
      ? await explain(llm, message, { before: planFacts(sc, current) }).catch(() => fallbackExplain(sc, current, null))
      : fallbackExplain(sc, current, null);
    return { reply, changes: [], scenario: null, plan: null, profitDelta: null };
  } catch (err) {
    console.error("retail ask failed", err);
    if (err instanceof UnknownSkuError) {
      return {
        reply: "",
        changes: [],
        scenario: null,
        plan: null,
        profitDelta: null,
        error: "لم أتمكن من مطابقة اسم المنتج مع قائمة المتجر الحالية. جرّب كتابة اسم المنتج بدقة كما يظهر في الجدول.",
      };
    }
    return { reply: "", changes: intent.changes, scenario: null, plan: null, profitDelta: null, error: "تعذّر حساب السيناريو الآن. حاول مرة أخرى بعد قليل." };
  }
}

export async function runOptions(sc: RetailScenario) {
  await ensureHighsWasm();
  const { partnerOptions } = await import("@/engine/retail/options");
  return partnerOptions(sc);
}
