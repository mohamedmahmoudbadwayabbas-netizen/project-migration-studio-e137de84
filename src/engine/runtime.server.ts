import { ensureHighsWasm } from "./highs-wasm.server";
import { GATEWAY_MODEL, GatewayLLMProvider } from './gateway-llm-provider.js';
import { InMemoryDecisionRepository, type DecisionEngineRepository } from './repository.js';
import { createDecisionEngineServer } from './server.js';
import { SupabaseDecisionRepository } from './supabase-repository.js';

// In-memory fallback only lives as long as one server instance; real data needs the database secrets.
let memoryRepo: InMemoryDecisionRepository | undefined;

/** Builds the engine handler per request: env is only readable inside a request on Workers. */
export async function getEngineHandler(): Promise<(request: Request) => Promise<Response>> {
  await ensureHighsWasm();
  const env = process.env;
  const url = env['ENGINE_SUPABASE_URL']?.trim();
  const key = env['ENGINE_SUPABASE_SERVICE_ROLE_KEY']?.trim();
  const storageMode = url && key ? 'supabase' : 'in-memory';
  const repo: DecisionEngineRepository =
    url && key
      ? new SupabaseDecisionRepository({ url, serviceRoleKey: key })
      : (memoryRepo ??= new InMemoryDecisionRepository());
  const apiKey = env['ENGINE_API_KEY']?.trim();
  return createDecisionEngineServer(repo, new GatewayLLMProvider(), {
    ...(apiKey ? { apiKey } : {}),
    storageMode,
    llmModel: GATEWAY_MODEL,
  });
}
