// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

import path from "node:path";

// The HiGHS solver's wasm must be a build-time module on the Worker (runtime wasm compilation is
// blocked there). Leave the `?module` import for nitro's wasm support to bundle.
const highsWasmModule = {
  name: "highs-wasm-module",
  enforce: "pre" as const,
  resolveId(id: string) {
    if (!id.endsWith("highs.wasm?module")) return null;
    return {
      id: path.resolve(__dirname, "node_modules/@bubblyworld/highs-ts/build/highs.wasm") + "?module",
      external: true,
    };
  },
};

export default defineConfig({
  vite: { plugins: [highsWasmModule] },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
