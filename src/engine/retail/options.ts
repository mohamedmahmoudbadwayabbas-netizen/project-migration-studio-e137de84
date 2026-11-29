import { optimizeRetail } from './optimizer.js';
import type { RetailScenario } from './types.js';

export interface PartnerOption {
  key: 'safe' | 'balanced' | 'max';
  title: string;
  budget: number;
  reserve: number;
  spend: number;
  netProfit: number;
  revenueAtRisk: number;
  itemsToBuy: number;
}

/** Share of available cash each option may spend; the rest stays as an emergency reserve. */
export const OPTION_SHARES = { safe: 0.5, balanced: 0.8, max: 1 } as const;
const TITLES = { safe: 'أقصى أمان للسيولة', balanced: 'التوازن', max: 'أقصى مبيعات' } as const;

export async function partnerOptions(sc: RetailScenario): Promise<PartnerOption[]> {
  const out: PartnerOption[] = [];
  for (const key of ['safe', 'balanced', 'max'] as const) {
    const budget = Math.round(sc.cash * OPTION_SHARES[key]);
    const plan = await optimizeRetail({ ...sc, cash: budget });
    out.push({
      key, title: TITLES[key], budget,
      reserve: sc.cash - plan.spend,
      spend: plan.spend, netProfit: plan.netProfit, revenueAtRisk: plan.revenueAtRisk,
      itemsToBuy: plan.skus.filter((s) => s.orderQty > 0).length,
    });
  }
  return out;
}
