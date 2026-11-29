import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { RetailScenarioSchema } from "@/engine/retail/types";

export const solveRetail = createServerFn({ method: "POST" })
  .inputValidator((d) => RetailScenarioSchema.parse(d))
  .handler(async ({ data }) => {
    const { runOptimize } = await import("./retail.server");
    return runOptimize(data);
  });

export const askRetail = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({ scenario: RetailScenarioSchema, message: z.string().min(1).max(1000) }).parse(d),
  )
  .handler(async ({ data }) => {
    const { runAsk } = await import("./retail.server");
    return runAsk(data.scenario, data.message);
  });

export const AssumptionsSchema = z.object({
  cash: z.number().nonnegative().max(1e9),
  costRatio: z.number().min(0.05).max(0.99),
  coverDays: z.number().int().min(1).max(365),
  leadTimeDays: z.number().int().min(0).max(90),
});

export const getLiveStore = createServerFn({ method: "POST" })
  .inputValidator((d) => AssumptionsSchema.parse(d))
  .handler(async ({ data }) => {
    const { loadLiveStore } = await import("./store-live.server");
    return loadLiveStore(data);
  });

export const getPartnerOptions = createServerFn({ method: "POST" })
  .inputValidator((d) => RetailScenarioSchema.parse(d))
  .handler(async ({ data }) => {
    const { runOptions } = await import("./retail.server");
    return runOptions(data);
  });
