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
