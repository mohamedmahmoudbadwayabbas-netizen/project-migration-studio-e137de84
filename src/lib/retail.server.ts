import { ensureHighsWasm } from "@/engine/highs-wasm.server";
import { GatewayLLMProvider } from "@/engine/gateway-llm-provider";
import { optimizeRetail } from "@/engine/retail/optimizer";
import { applyChanges, explain, parseIntent, planFacts, type ScenarioChange } from "@/engine/retail/copilot";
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

export async function runAsk(sc: RetailScenario, message: string): Promise<AskResult> {
  await ensureHighsWasm();
  const llm = new GatewayLLMProvider();
  const current = await optimizeRetail(sc);
  let intent;
  try {
    intent = await parseIntent(llm, sc, message);
  } catch (err) {
    console.error("retail intent failed", err);
    return { reply: "", changes: [], scenario: null, plan: null, profitDelta: null, error: "لم أفهم الطلب بشكل يمكن حسابه. جرّب صياغة أوضح، مثل: «معايا 200 ألف زيادة» أو «المورد اتأخر 5 أيام»." };
  }
  try {
    if (intent.kind === "what_if" && intent.changes.length > 0) {
      const next = applyChanges(sc, intent.changes);
      const plan = await optimizeRetail(next);
      const delta = plan.netProfit - current.netProfit;
      const reply = await explain(llm, message, { before: planFacts(sc, current), after: planFacts(next, plan), profitDelta: delta });
      return { reply, changes: intent.changes, scenario: next, plan, profitDelta: delta };
    }
    const reply = await explain(llm, message, { before: planFacts(sc, current) });
    return { reply, changes: [], scenario: null, plan: null, profitDelta: null };
  } catch (err) {
    console.error("retail ask failed", err);
    return { reply: "", changes: intent.changes, scenario: null, plan: null, profitDelta: null, error: "تعذّر حساب السيناريو الآن. حاول مرة أخرى بعد قليل." };
  }
}

export async function runOptions(sc: RetailScenario) {
  await ensureHighsWasm();
  const { partnerOptions } = await import("@/engine/retail/options");
  return partnerOptions(sc);
}
