import type { StateSnapshot } from './adapter.js';
import type { DecisionStatus } from './queue.js';
import type {
  CreateTenantInput,
  DecisionEngineRepository,
  OntologyGraphRecord,
  QueuedDecisionRecord,
  SolverRunRecord,
  StateSnapshotRecord,
  TenantApiKeyRecord,
  PurchaseOrderRecord,
  TenantRecord,
  WebhookEndpointRecord,
} from './repository.js';
import type { PlatformConnectionRecord, PlatformId } from './connectors/types.js';
import { OntologyGraphSchema, type OntologyGraph } from './schema.js';

export interface SupabaseConfig {
  url: string;
  serviceRoleKey: string;
  fetchFn?: typeof fetch;
}

/**
 * Production PostgreSQL / Supabase PostgREST implementation of DecisionEngineRepository
 * using Node's built-in fetch (zero external SDK dependencies).
 */
export class SupabaseDecisionRepository implements DecisionEngineRepository {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: SupabaseConfig) {
    this.baseUrl = config.url.replace(/\/+$/, '');
    this.serviceRoleKey = config.serviceRoleKey;
    this.fetchImpl = config.fetchFn ?? fetch;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}/rest/v1${path}`;
    const res = await this.fetchImpl(url, {
      ...init,
      headers: {
        apikey: this.serviceRoleKey,
        Authorization: `Bearer ${this.serviceRoleKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(init.headers ?? {}),
      },
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(
        `Supabase PostgREST error (${res.status} ${res.statusText}) on ${init.method ?? 'GET'} ${path}: ${errorText}`,
      );
    }

    const text = await res.text();
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  async verifyTenantApiKey(keyHash: string): Promise<TenantApiKeyRecord | null> {
    const rows = await this.request<TenantApiKeyRecord[]>(
      `/tenant_api_keys?key_hash=eq.${encodeURIComponent(keyHash)}&revoked_at=is.null&limit=1`,
    );
    return rows[0] ?? null;
  }

  async checkAndIncrementLlmUsage(
    tenantId: string,
    dailyLimit: number,
  ): Promise<{ allowed: boolean; callsCount: number }> {
    const rows = await this.request<Array<{ allowed: boolean; calls_count: number }>>(
      '/rpc/increment_llm_usage_atomic',
      {
        method: 'POST',
        body: JSON.stringify({
          p_tenant_id: tenantId,
          p_daily_limit: dailyLimit,
        }),
      },
    );
    const first = rows[0];
    if (!first) return { allowed: false, callsCount: dailyLimit };
    return { allowed: first.allowed, callsCount: first.calls_count };
  }

  async createTenant(
    input: CreateTenantInput,
    initialGraph: OntologyGraph,
  ): Promise<{ tenant: TenantRecord; graph: OntologyGraphRecord }> {
    const validatedGraph = OntologyGraphSchema.parse(initialGraph);

    const tenants = await this.request<TenantRecord[]>('/tenants', {
      method: 'POST',
      body: JSON.stringify({
        id: input.id,
        name: input.name,
        currency: input.currency ?? 'USD',
        environment: input.environment ?? 'live',
        webhook_url: input.webhook_url ?? null,
      }),
    });

    const graphs = await this.request<OntologyGraphRecord[]>('/ontology_graphs', {
      method: 'POST',
      body: JSON.stringify({
        tenant_id: input.id,
        version: 1,
        graph_json: validatedGraph,
        is_active: true,
      }),
    });

    return { tenant: tenants[0]!, graph: graphs[0]! };
  }

  async getTenant(tenantId: string): Promise<TenantRecord | null> {
    const rows = await this.request<TenantRecord[]>(
      `/tenants?id=eq.${encodeURIComponent(tenantId)}&limit=1`,
    );
    return rows[0] ?? null;
  }

  async getActiveGraph(tenantId: string): Promise<OntologyGraphRecord | null> {
    const rows = await this.request<OntologyGraphRecord[]>(
      `/ontology_graphs?tenant_id=eq.${encodeURIComponent(tenantId)}&is_active=eq.true&order=version.desc&limit=1`,
    );
    return rows[0] ?? null;
  }

  async saveGraphVersion(tenantId: string, graph: OntologyGraph): Promise<OntologyGraphRecord> {
    const validatedGraph = OntologyGraphSchema.parse(graph);
    return this.request<OntologyGraphRecord>('/rpc/save_graph_version_atomic', {
      method: 'POST',
      body: JSON.stringify({
        p_tenant_id: tenantId,
        p_graph_json: validatedGraph,
      }),
    });
  }

  async saveSnapshot(tenantId: string, snapshot: StateSnapshot): Promise<StateSnapshotRecord> {
    const rows = await this.request<StateSnapshotRecord[]>('/state_snapshots', {
      method: 'POST',
      body: JSON.stringify({
        tenant_id: tenantId,
        snapshot_json: snapshot,
        captured_at: snapshot.timestamp,
      }),
    });
    return rows[0]!;
  }

  async saveSolverRun(
    run: Omit<SolverRunRecord, 'id' | 'created_at'> & { id?: string; created_at?: string },
  ): Promise<SolverRunRecord> {
    const rows = await this.request<SolverRunRecord[]>('/solver_runs', {
      method: 'POST',
      body: JSON.stringify({
        ...(run.id !== undefined ? { id: run.id } : {}),
        tenant_id: run.tenant_id,
        graph_version: run.graph_version,
        snapshot_id: run.snapshot_id,
        status: run.status,
        objective_value: run.objective_value,
        solution_json: run.solution_json,
        bottlenecks_json: run.bottlenecks_json,
        duration_ms: run.duration_ms,
        ...(run.created_at !== undefined ? { created_at: run.created_at } : {}),
      }),
    });
    return rows[0]!;
  }

  async getLatestSolverRun(tenantId: string): Promise<SolverRunRecord | null> {
    const rows = await this.request<SolverRunRecord[]>(
      `/solver_runs?tenant_id=eq.${encodeURIComponent(tenantId)}&order=created_at.desc&limit=1`,
    );
    return rows[0] ?? null;
  }

  async saveDecisions(decisions: QueuedDecisionRecord[]): Promise<QueuedDecisionRecord[]> {
    if (decisions.length === 0) return [];
    return this.request<QueuedDecisionRecord[]>('/decision_queue', {
      method: 'POST',
      body: JSON.stringify(decisions),
    });
  }

  async listDecisions(
    tenantId: string,
    filter?: { status?: DecisionStatus; run_id?: string },
  ): Promise<QueuedDecisionRecord[]> {
    let query = `/decision_queue?tenant_id=eq.${encodeURIComponent(tenantId)}&order=created_at.desc`;
    if (filter?.status !== undefined) {
      query += `&status=eq.${encodeURIComponent(filter.status)}`;
    }
    if (filter?.run_id !== undefined) {
      query += `&run_id=eq.${encodeURIComponent(filter.run_id)}`;
    }
    return this.request<QueuedDecisionRecord[]>(query);
  }

  async getDecision(tenantId: string, decisionId: string): Promise<QueuedDecisionRecord | null> {
    const rows = await this.request<QueuedDecisionRecord[]>(
      `/decision_queue?id=eq.${encodeURIComponent(decisionId)}&tenant_id=eq.${encodeURIComponent(tenantId)}&limit=1`,
    );
    return rows[0] ?? null;
  }

  async decide(
    tenantId: string,
    decisionId: string,
    action: 'approve' | 'reject',
    reason?: string,
  ): Promise<QueuedDecisionRecord> {
    return this.request<QueuedDecisionRecord>('/rpc/approve_decision_atomic', {
      method: 'POST',
      body: JSON.stringify({
        p_tenant_id: tenantId,
        p_decision_id: decisionId,
        p_action: action,
        p_reason: reason ?? null,
        p_actor_type: 'api',
      }),
    });
  }

  async supersedePendingDecisions(tenantId: string, activeRunId: string): Promise<number> {
    return this.request<number>('/rpc/supersede_pending_decisions_atomic', {
      method: 'POST',
      body: JSON.stringify({ p_tenant_id: tenantId, p_active_run_id: activeRunId }),
    });
  }

  async createPurchaseOrder(input: {
    tenant_id: string;
    decision_id: string;
    sku_id: string;
    supplier_name: string;
    ordered_qty: number;
    unit_cost: number;
    approved_by?: string | null;
    idempotency_key?: string | null;
  }): Promise<PurchaseOrderRecord> {
    const rows = await this.request<PurchaseOrderRecord[]>('/purchase_orders', {
      method: 'POST',
      body: JSON.stringify({
        tenant_id: input.tenant_id,
        decision_id: input.decision_id,
        sku_id: input.sku_id,
        supplier_name: input.supplier_name,
        ordered_qty: input.ordered_qty,
        unit_cost: input.unit_cost,
        total_cost: Math.round(input.ordered_qty * input.unit_cost * 100) / 100,
        status: 'created',
        approved_by: input.approved_by ?? null,
        idempotency_key: input.idempotency_key ?? null,
      }),
    });
    return rows[0]!;
  }

  async registerWebhook(input: {
    tenant_id: string;
    url: string;
    signing_secret: string;
    events: string[];
  }): Promise<WebhookEndpointRecord> {
    const rows = await this.request<WebhookEndpointRecord[]>('/webhook_endpoints', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return rows[0]!;
  }

  async listWebhooks(tenantId: string): Promise<WebhookEndpointRecord[]> {
    return this.request<WebhookEndpointRecord[]>(
      `/webhook_endpoints?tenant_id=eq.${encodeURIComponent(tenantId)}&is_active=eq.true`,
    );
  }

  async logIntegrationEvent(input: {
    tenant_id: string;
    endpoint_id: string | null;
    event_type: string;
    status_code: number | null;
    attempts: number;
    success: boolean;
    error_message: string | null;
    payload_json: Record<string, unknown>;
  }): Promise<void> {
    await this.request<unknown>('/integration_event_logs', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async getIdempotentResponse(
    tenantId: string,
    route: string,
    idempotencyKey: string,
  ): Promise<{ statusCode: number; response: unknown } | null> {
    const rows = await this.request<Array<{ status_code: number; response_json: unknown }>>(
      `/idempotency_records?tenant_id=eq.${encodeURIComponent(tenantId)}&route=eq.${encodeURIComponent(route)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&limit=1`,
    );
    const row = rows[0];
    return row ? { statusCode: row.status_code, response: row.response_json } : null;
  }

  async saveIdempotentResponse(
    tenantId: string,
    route: string,
    idempotencyKey: string,
    statusCode: number,
    response: unknown,
  ): Promise<void> {
    await this.request<unknown>('/idempotency_records', {
      method: 'POST',
      body: JSON.stringify({
        tenant_id: tenantId,
        route,
        idempotency_key: idempotencyKey,
        status_code: statusCode,
        response_json: response,
      }),
    });
  }

  async saveOAuthState(input: {
    state: string;
    tenant_id: string;
    platform: PlatformId;
    shop_domain?: string | null;
    redirect_uri: string;
    expires_at: string;
  }): Promise<void> {
    await this.request<unknown>('/oauth_states', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async consumeOAuthState(state: string) {
    const rows = await this.request<Array<{
      tenant_id: string;
      platform: PlatformId;
      shop_domain: string | null;
      redirect_uri: string;
      expires_at: string;
    }>>(`/oauth_states?state=eq.${encodeURIComponent(state)}&limit=1`);
    const found = rows[0];
    if (!found) return null;
    await this.request<unknown>(`/oauth_states?state=eq.${encodeURIComponent(state)}`, { method: 'DELETE' });
    if (Date.parse(found.expires_at) < Date.now()) return null;
    return {
      tenant_id: found.tenant_id,
      platform: found.platform,
      shop_domain: found.shop_domain,
      redirect_uri: found.redirect_uri,
    };
  }

  async upsertPlatformConnection(input: {
    tenant_id: string;
    platform: PlatformId;
    shop_domain: string;
    encrypted_access_token: string;
    token_iv: string;
    scope: string | null;
    webhook_secret: string;
  }): Promise<PlatformConnectionRecord> {
    const rows = await this.request<PlatformConnectionRecord[]>('/tenant_platform_connections', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        ...input,
        status: 'connected',
        updated_at: new Date().toISOString(),
      }),
    });
    return rows[0]!;
  }

  async getPlatformConnection(tenantId: string, platform: PlatformId): Promise<PlatformConnectionRecord | null> {
    const rows = await this.request<PlatformConnectionRecord[]>(
      `/tenant_platform_connections?tenant_id=eq.${encodeURIComponent(tenantId)}&platform=eq.${encodeURIComponent(platform)}&limit=1`,
    );
    return rows[0] ?? null;
  }
}
