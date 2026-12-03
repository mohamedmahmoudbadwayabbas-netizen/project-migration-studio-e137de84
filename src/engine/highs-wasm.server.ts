import type { Model } from "@bubblyworld/highs-ts";

export type HighsSolution = Awaited<ReturnType<Model["solve"]>>;

export interface HighsSolveOptions {
  /** Maximum solver wall-clock time in seconds (default 4.5s for Worker CPU safety). */
  timeLimitSec?: number;
}

/**
 * Production (Worker) only: runtime wasm compilation is blocked there, so the HiGHS solver's
 * wasm is bundled as a prebuilt module and handed to the solver via globalThis.__highsWasm.
 * In dev and tests (Node) HiGHS loads its own wasm file.
 */
export async function ensureHighsWasm(): Promise<void> {
  if (!import.meta.env.PROD) return;
  const g = globalThis as { __highsWasm?: WebAssembly.Module };
  if (g.__highsWasm) return;
  // @ts-expect-error resolved by the build (see vite.config.ts highs-wasm-module)
  const mod = (await import("../../node_modules/@bubblyworld/highs-ts/build/highs.wasm?module")) as {
    default: WebAssembly.Module;
  };
  g.__highsWasm = mod.default;
}

export function isUsableSolverStatus(status: string): boolean {
  return status === "optimal" || status === "time_limit_reached" || status === "feasible";
}

/**
 * Unified HiGHS solver invocation shared by both the ontology compiler and retail optimizer.
 * Enforces a CPU time limit so 300+ SKU models never stall Cloudflare Workers.
 */
export async function solveHighsModel(
  model: Model,
  opts: HighsSolveOptions = {},
): Promise<HighsSolution> {
  const prebuilt = (globalThis as { __highsWasm?: WebAssembly.Module }).__highsWasm;
  const timeLimit = opts.timeLimitSec ?? 4.5;

  const solveOpts: Record<string, unknown> = {
    time_limit: timeLimit,
  };

  if (prebuilt) {
    solveOpts["moduleOverrides"] = {
      instantiateWasm: (
        imports: WebAssembly.Imports,
        done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void,
      ) => {
        void WebAssembly.instantiate(prebuilt, imports).then((i) => done(i, prebuilt));
        return {};
      },
    };
  }

  return model.solve(solveOpts as Parameters<Model["solve"]>[0]);
}
