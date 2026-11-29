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
