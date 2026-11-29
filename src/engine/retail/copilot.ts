import { z } from 'zod';
import type { LLMProvider } from '../ai-bridge.js';
import { RetailScenarioSchema, type RetailPlan, type RetailScenario } from './types.js';

/** The only changes the assistant may make. The model never writes numbers into the plan itself. */
export const ScenarioChangeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('cash_delta'), amount: z.number() }),
  z.object({ type: z.literal('cash_set'), amount: z.number().nonnegative() }),
  z.object({ type: z.literal('lead_time_delta'), sku_id: z.string(), days: z.number() }),
  z.object({ type: z.literal('demand_multiplier'), sku_id: z.string(), factor: z.number().positive().max(10) }),
  z.object({ type: z.literal('price_set'), sku_id: z.string(), price: z.number().positive() }),
  z.object({ type: z.literal('cost_set'), sku_id: z.string(), cost: z.number().positive() }),
  z.object({ type: z.literal('horizon_set'), days: z.number().int().min(7).max(120) }),
  z.object({ type: z.literal('warehouse_set'), capacity: z.number().positive() }),
]);
export type ScenarioChange = z.infer<typeof ScenarioChangeSchema>;

const IntentSchema = z.object({
  kind: z.enum(['what_if', 'question']),
  changes: z.array(ScenarioChangeSchema).max(10).default([]),
});

export class UnknownSkuError extends Error {}

export function applyChanges(sc: RetailScenario, changes: ScenarioChange[]): RetailScenario {
  const next: RetailScenario = structuredClone(sc);
  const sku = (id: string) => {
    const s = next.skus.find((k) => k.id === id);
    if (!s) throw new UnknownSkuError(`unknown sku ${id}`);
    return s;
  };
  for (const c of changes) {
    switch (c.type) {
      case 'cash_delta': next.cash = Math.max(0, next.cash + c.amount); break;
      case 'cash_set': next.cash = c.amount; break;
      case 'lead_time_delta': { const s = sku(c.sku_id); s.leadTimeDays = Math.max(0, Math.round(s.leadTimeDays + c.days)); break; }
      case 'demand_multiplier': { const s = sku(c.sku_id); s.dailyDemand = s.dailyDemand * c.factor; break; }
      case 'price_set': sku(c.sku_id).price = c.price; break;
      case 'cost_set': sku(c.sku_id).cost = c.cost; break;
      case 'horizon_set': next.horizonDays = c.days; break;
      case 'warehouse_set': next.warehouseCapacity = c.capacity; break;
    }
  }
  return RetailScenarioSchema.parse(next);
}

function catalog(sc: RetailScenario): string {
  return sc.skus.map((s) => `${s.id} | ${s.name} | supplier=${s.supplier} | lead=${s.leadTimeDays}d`).join('\n');
}

export async function parseIntent(llm: LLMProvider, sc: RetailScenario, message: string) {
  const system = [
    'You translate a store owner\'s message (Arabic or English, often Egyptian dialect) into structured scenario changes.',
    'Never compute plans or invent numbers that the user did not state. Only map what the user said.',
    'Return JSON: {"kind":"what_if"|"question","changes":[...]}.',
    'Allowed change types:',
    '- {"type":"cash_delta","amount":number}  (extra money: +, less money: -)',
    '- {"type":"cash_set","amount":number}',
    '- {"type":"lead_time_delta","sku_id":string,"days":number}  (supplier delay applies to every SKU of that supplier: emit one per SKU)',
    '- {"type":"demand_multiplier","sku_id":string,"factor":number}  (e.g. +50% demand → 1.5)',
    '- {"type":"price_set","sku_id":string,"price":number}',
    '- {"type":"cost_set","sku_id":string,"cost":number}',
    '- {"type":"horizon_set","days":integer 7-120}',
    '- {"type":"warehouse_set","capacity":number}',
    'If the message only asks about the current plan, use kind "question" with no changes.',
    'Use only these SKU ids:',
    catalog(sc),
  ].join('\n');
  const raw = await llm.completeJson(system, message);
  return IntentSchema.parse(raw);
}

export function planFacts(sc: RetailScenario, plan: RetailPlan): string {
  const lines = [
    `cash=${sc.cash} ${sc.currency}, horizon=${sc.horizonDays}d, net_profit=${plan.netProfit}, spend=${plan.spend}, cash_left=${plan.cashLeft}, dead_stock_value=${plan.deadStockValue}`,
    ...plan.skus.filter((s) => s.orderQty > 0).map((s) => {
      const k = sc.skus.find((x) => x.id === s.id)!;
      return `order ${s.orderQty} x ${k.name} cost=${s.orderCost}${s.takesBulkOffer ? ' (bulk offer)' : ''}`;
    }),
    ...plan.decisions.slice(0, 8).map((d) => `decision: ${d.title} — ${d.detail}`),
  ];
  return lines.join('\n');
}

export async function explain(
  llm: LLMProvider,
  message: string,
  facts: { before: string; after?: string; profitDelta?: number },
): Promise<string> {
  const system = [
    'You are a sharp business partner for an electronics store owner. Reply in the user\'s language (Egyptian Arabic is fine), short and concrete.',
    'Use ONLY numbers in the FACTS. Never invent or recompute numbers. The plan came from a mathematical optimizer.',
    'Max 120 words. Plain text only: no markdown, no asterisks. Start each point on its own line with "• ".',
  ].join('\n');
  const user = [
    `USER: ${message}`,
    `FACTS (current plan):\n${facts.before}`,
    facts.after ? `FACTS (plan after the change):\n${facts.after}\nprofit_delta=${facts.profitDelta}` : '',
  ].join('\n\n');
  return llm.completeText(system, user);
}
