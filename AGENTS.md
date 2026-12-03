<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Decision engine (imported project)
- Engine code lives in `src/engine/` (server-only), tests in `src/test/engine/` (`// @vitest-environment node`). Why: ported from a standalone node:http service; keep its logic intact.
- All `/api/*` paths go through `src/routes/api/$.ts` into the original router via `src/engine/http-shim.ts`. Why: preserves the original public API paths and error mapping.
- `/demo` serves `src/engine/demo.html` raw; `/health` is its own route. Why: keep the original Arabic demo UI unchanged.
- HiGHS wasm: production loads it as a build-time module (`highs-wasm.server.ts`, vite plugin `highs-wasm-module`, `patches/@bubblyworld%2Fhighs-ts@1.4.1.patch` adding `moduleOverrides`). Why: the Worker blocks runtime wasm compilation; removing any of these breaks solving after publish only.
- Default LLM is the Lovable AI Gateway (`gateway-llm-provider.ts`); a per-request user key (`x-llm-api-key` / `llmApiKey`) still uses the OpenAI-compatible provider. Why: preserve the original override.
- Storage: `ENGINE_SUPABASE_URL` + `ENGINE_SUPABASE_SERVICE_ROLE_KEY` (user's own Supabase, schema in `db/schema.sql`), else in-memory. Nibras store reads `NIBRAS_SUPABASE_*`, falling back to the engine pair. Why: Lovable Cloud enabling was blocked by the user's tool preference.
- Store decision dashboard (`/store`): purchase/cash MILP in `src/engine/retail/` (own small model, not the ontology graph), called via `src/lib/retail.functions.ts`. Why: structured store data in, deterministic plan out; the LLM only maps chat to whitelisted `ScenarioChange`s and explains solver facts, never produces plan numbers.
- Live store data (`/store?src=live`): `store-mapper.ts` maps DB rows to `RetailScenario` and returns a facts list marking every field measured/assumed/missing; missing inputs come only from owner-editable assumptions. Why: the partner must never invent numbers silently.
- Partner options (safe/balanced/max) are the same MILP at fixed cash shares (`OPTION_SHARES`). Why: choices differ only by reserve, so they stay comparable and deterministic.
- UI/UX Blueprint (Phase 6): see `docs/UI_UX_BLUEPRINT.md` for the official Obsidian & Liquid Glass, Motion, 3D, and 6-view executive dashboard specifications.
