import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { RetailScenarioSchema } from "@/engine/retail/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden: Admin access required") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export interface RoleCheckerClient {
  rpc: (
    fn: "has_role",
    args: { _role: string; _user_id: string },
  ) => PromiseLike<{ data: boolean | null; error: { message: string } | null }>;
}

export async function assertAdminRole(supabase: RoleCheckerClient, userId: string): Promise<void> {
  const { data: isAdmin, error } = await supabase.rpc("has_role", {
    _role: "admin",
    _user_id: userId,
  });
  if (error || !isAdmin) {
    throw new ForbiddenError();
  }
}

export const requireAdmin = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    await assertAdminRole(context.supabase, context.userId);
    return next({ context });
  });

export const solveRetail = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) => RetailScenarioSchema.parse(d))
  .handler(async ({ data }) => {
    const { runOptimize } = await import("./retail.server");
    return runOptimize(data);
  });

export const askRetail = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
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
  .middleware([requireAdmin])
  .inputValidator((d) => AssumptionsSchema.parse(d))
  .handler(async ({ data }) => {
    const { loadLiveStore } = await import("./store-live.server");
    return loadLiveStore(data);
  });

export const getPartnerOptions = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) => RetailScenarioSchema.parse(d))
  .handler(async ({ data }) => {
    const { runOptions } = await import("./retail.server");
    return runOptions(data);
  });
