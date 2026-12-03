import { randomUUID } from 'node:crypto';
import type { StateSnapshot } from './adapter.js';
import type { Bottleneck } from './analyzer.js';
import type { SolveResult } from './compiler.js';
import type { DecisionItem, DecisionStatus } from './queue.js';
import type { PlatformConnectionRecord, PlatformId } from './connectors/types.js';
import { OntologyGraphSchema, type OntologyGraph } from './schema.js';

export type ApiKeyEnvironment = 'live' | 'test';

export interface TenantRecord {
  id: string;
  name: string;
  currency: string;
  environment?: ApiKeyEnvironment | undefined;
  webhook_url: string | null;
  created_at: string;
}

export interface TenantApiKeyRecord {
  id: string;
  tenant_id: string;
  key_prefix: string;
  key_hash: string;
  environment: ApiKeyEnvironment;
  created_at: string;
  revoked_at: string | null;
}

export interface DecisionAuditLogRecord {
  id: string;
  decision_id: string;
  tenant_id: string;
  action: 'approve' | 'reject';
  reason: string | null;
  actor_type: string;
  created_at: string;
}

export interface OntologyGraphRecord {
  id: string;
  tenant_id: string;
  version: number;
  graph_json: OntologyGraph;
  is_active: boolean;
  created_at: string;
}

export interface StateSnapshotRecord {
  id: string;
  tenant_id: string;
  snapshot_json: StateSnapshot;
  captured_at: string;
}

export interface SolverRunRecord {
  id: string;
  tenant_id: string;
  graph_version: number;
  snapshot_id: string;
  status: string;
  objective_value: number;
  solution_json: SolveResult;
  bottlenecks_json: Bottleneck[];
  duration_ms: number;
  created_at: string;
}

export interface QueuedDecisionRecord extends DecisionItem {
  explanation_text: string | null;
}

export interface CreateTenantInput {
  id: string;
  name: string;
  currency?: string | undefined;
  environment?: ApiKeyEnvironment | undefined;
  webhook_url?: string | null;
}

export interface DecisionEngineRepository {
  createTenant(
    input: CreateTenantInput,
    initialGraph: OntologyGraph,
  ): Promise<{ tenant: TenantRecord; graph: OntologyGraphRecord }>;
  getTenant(tenantId: string): Promise<TenantRecord | null>;
  getActiveGraph(tenantId: string): Promise<OntologyGraphRecord | null>;
  saveGraphVersion(tenantId: string, graph: OntologyGraph): Promise<OntologyGraphRecord>;
  saveSnapshot(tenantId: string, snapshot: StateSnapshot): Promise<StateSnapshotRecord>;
  saveSolverRun(
    run: Omit<SolverRunRecord, 'id' | 'created_at'> & { id?: string; created_at?: string },
  ): Promise<SolverRunRecord>;
  getLatestSolverRun(tenantId: string): Promise<SolverRunRecord | null>;
  saveDecisions(decisions: QueuedDecisionRecord[]): Promise<QueuedDecisionRecord[]>;
  listDecisions(
    tenantId: string,
    filter?: { status?: DecisionStatus; run_id?: string },
  ): Promise<QueuedDecisionRecord[]>;
  getDecision(tenantId: string, decisionId: string): Promise<QueuedDecisionRecord | null>;
  decide(
    tenantId: string,
    decisionId: string,
    action: 'approve' | 'reject',
    reason?: string,
  ): Promise<QueuedDecisionRecord>;
  verifyTenantApiKey?(keyHash: string): Promise<TenantApiKeyRecord | null>;
  checkAndIncrementLlmUsage?(
    tenantId: string,
    dailyLimit: number,
  ): Promise<{ allowed: boolean; callsCount: number }>;
  supersedePendingDecisions?(tenantId: string, activeRunId: string): Promise<number>;
  createPurchaseOrder?(input: {
    tenant_id: string;
    decision_id: string;
    sku_id: string;
    supplier_name: string;
    ordered_qty: number;
    unit_cost: number;
    approved_by?: string | null;
    idempotency_key?: string | null;
  }): Promise<PurchaseOrderRecord>;
  registerWebhook?(input: {
    tenant_id: string;
    url: string;
    signing_secret: string;
    events: string[];
  }): Promise<WebhookEndpointRecord>;
  listWebhooks?(tenantId: string): Promise<WebhookEndpointRecord[]>;
  logIntegrationEvent?(input: {
    tenant_id: string;
    endpoint_id: string | null;
    event_type: string;
    status_code: number | null;
    attempts: number;
    success: boolean;
    error_message: string | null;
    payload_json: Record<string, unknown>;
  }): Promise<void>;
  getIdempotentResponse?(
    tenantId: string,
    route: string,
    idempotencyKey: string,
  ): Promise<{ statusCode: number; response: unknown } | null>;
  saveIdempotentResponse?(
    tenantId: string,
    route: string,
    idempotencyKey: string,
    statusCode: number,
    response: unknown,
  ): Promise<void>;
  saveOAuthState?(input: {
    state: string;
    tenant_id: string;
    platform: PlatformId;
    shop_domain?: string | null;
    redirect_uri: string;
    expires_at: string;
  }): Promise<void>;
  consumeOAuthState?(state: string): Promise<{
    tenant_id: string;
    platform: PlatformId;
    shop_domain: string | null;
    redirect_uri: string;
  } | null>;
  upsertPlatformConnection?(input: {
    tenant_id: string;
    platform: PlatformId;
    shop_domain: string;
    encrypted_access_token: string;
    token_iv: string;
    scope: string | null;
    webhook_secret: string;
  }): Promise<PlatformConnectionRecord>;
  getPlatformConnection?(tenantId: string, platform: PlatformId): Promise<PlatformConnectionRecord | null>;
}

export interface PurchaseOrderRecord {
  id: string;
  tenant_id: string;
  decision_id: string;
  sku_id: string;
  supplier_name: string;
  ordered_qty: number;
  unit_cost: number;
  total_cost: number;
  status: 'created' | 'sent' | 'received' | 'cancelled';
  approved_by: string | null;
  idempotency_key: string | null;
  created_at: string;
}

export interface WebhookEndpointRecord {
  id: string;
  tenant_id: string;
  url: string;
  signing_secret: string;
  events: string[];
  is_active: boolean;
  created_at: string;
}

/**
 * Zero-dependency in-memory implementation of DecisionEngineRepository
 * mirroring the PostgreSQL tables and atomic RPCs in db/schema.sql.
 */
export class InMemoryDecisionRepository implements DecisionEngineRepository {
  private readonly tenants = new Map<string, TenantRecord>();
  private readonly graphs = new Map<string, OntologyGraphRecord[]>();
  private readonly snapshots = new Map<string, StateSnapshotRecord[]>();
  private readonly runs = new Map<string, SolverRunRecord[]>();
  private readonly decisions = new Map<string, QueuedDecisionRecord>();
  private readonly apiKeys = new Map<string, TenantApiKeyRecord>();
  private readonly llmUsage = new Map<string, number>();
  private readonly auditLog: DecisionAuditLogRecord[] = [];
  private readonly purchaseOrders: PurchaseOrderRecord[] = [];
  private readonly webhooks: WebhookEndpointRecord[] = [];
  private readonly integrationLogs: Array<Record<string, unknown>> = [];
  private readonly idempotencyStore = new Map<string, { statusCode: number; response: unknown }>();
  private readonly oauthStates = new Map<string, { tenant_id: string; platform: PlatformId; shop_domain: string | null; redirect_uri: string; expires_at: string }>();
  private readonly platformConnections = new Map<string, PlatformConnectionRecord>();

  registerTenantApiKey(input: {
    tenant_id: string;
    key_prefix: string;
    key_hash: string;
    environment: ApiKeyEnvironment;
    revoked_at?: string | null;
  }): TenantApiKeyRecord {
    const record: TenantApiKeyRecord = {
      id: randomUUID(),
      tenant_id: input.tenant_id,
      key_prefix: input.key_prefix,
      key_hash: input.key_hash,
      environment: input.environment,
      created_at: new Date().toISOString(),
      revoked_at: input.revoked_at ?? null,
    };
    this.apiKeys.set(record.key_hash, record);
    return record;
  }

  async verifyTenantApiKey(keyHash: string): Promise<TenantApiKeyRecord | null> {
    const found = this.apiKeys.get(keyHash);
    if (!found || found.revoked_at !== null) return null;
    return found;
  }

  async checkAndIncrementLlmUsage(
    tenantId: string,
    dailyLimit: number,
  ): Promise<{ allowed: boolean; callsCount: number }> {
    const today = new Date().toISOString().slice(0, 10);
    const key = `${tenantId}:${today}`;
    const current = this.llmUsage.get(key) ?? 0;
    if (current >= dailyLimit) {
      return { allowed: false, callsCount: current };
    }
    const next = current + 1;
    this.llmUsage.set(key, next);
    return { allowed: true, callsCount: next };
  }

  getAuditLog(tenantId?: string): DecisionAuditLogRecord[] {
    if (!tenantId) return [...this.auditLog];
    return this.auditLog.filter((entry) => entry.tenant_id === tenantId);
  }

  async createTenant(
    input: CreateTenantInput,
    initialGraph: OntologyGraph,
  ): Promise<{ tenant: TenantRecord; graph: OntologyGraphRecord }> {
    if (this.tenants.has(input.id)) {
      throw new Error(`Tenant "${input.id}" already exists`);
    }

    const validatedGraph = OntologyGraphSchema.parse(initialGraph);
    const now = new Date().toISOString();

    const tenant: TenantRecord = {
      id: input.id,
      name: input.name,
      currency: input.currency ?? 'USD',
      environment: input.environment ?? 'live',
      webhook_url: input.webhook_url ?? null,
      created_at: now,
    };
    this.tenants.set(tenant.id, tenant);

    const graphRecord: OntologyGraphRecord = {
      id: randomUUID(),
      tenant_id: tenant.id,
      version: 1,
      graph_json: structuredClone(validatedGraph),
      is_active: true,
      created_at: now,
    };
    this.graphs.set(tenant.id, [graphRecord]);

    return { tenant, graph: graphRecord };
  }

  async getTenant(tenantId: string): Promise<TenantRecord | null> {
    return this.tenants.get(tenantId) ?? null;
  }

  async getActiveGraph(tenantId: string): Promise<OntologyGraphRecord | null> {
    const list = this.graphs.get(tenantId) ?? [];
    return list.find((g) => g.is_active) ?? null;
  }

  async saveGraphVersion(tenantId: string, graph: OntologyGraph): Promise<OntologyGraphRecord> {
    if (!this.tenants.has(tenantId)) {
      throw new Error(`Tenant "${tenantId}" not found`);
    }
    const validated = OntologyGraphSchema.parse(graph);
    const list = this.graphs.get(tenantId) ?? [];

    let maxVersion = 0;
    for (const g of list) {
      g.is_active = false;
      if (g.version > maxVersion) maxVersion = g.version;
    }

    const record: OntologyGraphRecord = {
      id: randomUUID(),
      tenant_id: tenantId,
      version: maxVersion + 1,
      graph_json: structuredClone(validated),
      is_active: true,
      created_at: new Date().toISOString(),
    };
    list.push(record);
    this.graphs.set(tenantId, list);
    return record;
  }

  async saveSnapshot(tenantId: string, snapshot: StateSnapshot): Promise<StateSnapshotRecord> {
    if (!this.tenants.has(tenantId)) {
      throw new Error(`Tenant "${tenantId}" not found`);
    }
    const record: StateSnapshotRecord = {
      id: randomUUID(),
      tenant_id: tenantId,
      snapshot_json: structuredClone(snapshot),
      captured_at: snapshot.timestamp,
    };
    const list = this.snapshots.get(tenantId) ?? [];
    list.push(record);
    this.snapshots.set(tenantId, list);
    return record;
  }

  async saveSolverRun(
    run: Omit<SolverRunRecord, 'id' | 'created_at'> & { id?: string; created_at?: string },
  ): Promise<SolverRunRecord> {
    if (!this.tenants.has(run.tenant_id)) {
      throw new Error(`Tenant "${run.tenant_id}" not found`);
    }
    const record: SolverRunRecord = {
      ...run,
      id: run.id ?? randomUUID(),
      created_at: run.created_at ?? new Date().toISOString(),
    };
    const list = this.runs.get(run.tenant_id) ?? [];
    list.push(record);
    this.runs.set(run.tenant_id, list);
    return record;
  }

  async getLatestSolverRun(tenantId: string): Promise<SolverRunRecord | null> {
    const list = this.runs.get(tenantId) ?? [];
    return list.length > 0 ? list[list.length - 1]! : null;
  }

  async saveDecisions(decisions: QueuedDecisionRecord[]): Promise<QueuedDecisionRecord[]> {
    const saved: QueuedDecisionRecord[] = [];
    for (const d of decisions) {
      if (this.decisions.has(d.id)) {
        throw new Error(`Decision "${d.id}" already exists`);
      }
      const copy = structuredClone(d);
      this.decisions.set(copy.id, copy);
      saved.push(copy);
    }
    return saved;
  }

  async listDecisions(
    tenantId: string,
    filter?: { status?: DecisionStatus; run_id?: string },
  ): Promise<QueuedDecisionRecord[]> {
    return Array.from(this.decisions.values()).filter((d) => {
      if (d.tenant_id !== tenantId) return false;
      if (filter?.status !== undefined && d.status !== filter.status) return false;
      if (filter?.run_id !== undefined && d.run_id !== filter.run_id) return false;
      return true;
    });
  }

  async getDecision(tenantId: string, decisionId: string): Promise<QueuedDecisionRecord | null> {
    const found = this.decisions.get(decisionId);
    if (!found || found.tenant_id !== tenantId) return null;
    return found;
  }

  async decide(
    tenantId: string,
    decisionId: string,
    action: 'approve' | 'reject',
    reason?: string,
  ): Promise<QueuedDecisionRecord> {
    const existing = await this.getDecision(tenantId, decisionId);
    if (!existing) {
      throw new Error(`Decision "${decisionId}" not found for tenant "${tenantId}"`);
    }
    if (existing.status !== 'pending') {
      throw new Error(
        `Decision "${decisionId}" is already "${existing.status}" and cannot be modified`,
      );
    }

    const now = new Date().toISOString();
    const updated: QueuedDecisionRecord = {
      ...existing,
      status: action === 'approve' ? 'approved' : 'rejected',
      decided_at: now,
      webhook_payload: {
        ...existing.webhook_payload,
        event: action === 'approve' ? 'decision.approved' : 'decision.rejected',
        ...(action === 'reject' && reason !== undefined ? { reason } : {}),
      },
    };
    this.decisions.set(decisionId, updated);
    this.auditLog.push({
      id: randomUUID(),
      decision_id: decisionId,
      tenant_id: tenantId,
      action,
      reason: reason ?? null,
      actor_type: 'api',
      created_at: now,
    });
    return structuredClone(updated);
  }

  async supersedePendingDecisions(tenantId: string, activeRunId: string): Promise<number> {
    let count = 0;
    const now = new Date().toISOString();
    for (const [id, d] of this.decisions.entries()) {
      if (d.tenant_id === tenantId && d.status === 'pending' && d.run_id !== activeRunId) {
        this.decisions.set(id, {
          ...d,
          status: 'superseded' as DecisionStatus,
          decided_at: now,
        });
        count += 1;
      }
    }
    return count;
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
    if (input.idempotency_key) {
      const existing = this.purchaseOrders.find(
        (po) => po.tenant_id === input.tenant_id && po.idempotency_key === input.idempotency_key,
      );
      if (existing) return existing;
    }
    const record: PurchaseOrderRecord = {
      id: randomUUID(),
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
      created_at: new Date().toISOString(),
    };
    this.purchaseOrders.push(record);
    return record;
  }

  getPurchaseOrders(tenantId: string): PurchaseOrderRecord[] {
    return this.purchaseOrders.filter((po) => po.tenant_id === tenantId);
  }

  async registerWebhook(input: {
    tenant_id: string;
    url: string;
    signing_secret: string;
    events: string[];
  }): Promise<WebhookEndpointRecord> {
    const rec: WebhookEndpointRecord = {
      id: randomUUID(),
      tenant_id: input.tenant_id,
      url: input.url,
      signing_secret: input.signing_secret,
      events: input.events,
      is_active: true,
      created_at: new Date().toISOString(),
    };
    this.webhooks.push(rec);
    return rec;
  }

  async listWebhooks(tenantId: string): Promise<WebhookEndpointRecord[]> {
    return this.webhooks.filter((w) => w.tenant_id === tenantId && w.is_active);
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
    this.integrationLogs.push({ ...input, id: randomUUID(), created_at: new Date().toISOString() });
  }

  async getIdempotentResponse(
    tenantId: string,
    route: string,
    idempotencyKey: string,
  ): Promise<{ statusCode: number; response: unknown } | null> {
    return this.idempotencyStore.get(`${tenantId}:${route}:${idempotencyKey}`) ?? null;
  }

  async saveIdempotentResponse(
    tenantId: string,
    route: string,
    idempotencyKey: string,
    statusCode: number,
    response: unknown,
  ): Promise<void> {
    this.idempotencyStore.set(`${tenantId}:${route}:${idempotencyKey}`, { statusCode, response });
  }

  async saveOAuthState(input: {
    state: string;
    tenant_id: string;
    platform: PlatformId;
    shop_domain?: string | null;
    redirect_uri: string;
    expires_at: string;
  }): Promise<void> {
    this.oauthStates.set(input.state, {
      tenant_id: input.tenant_id,
      platform: input.platform,
      shop_domain: input.shop_domain ?? null,
      redirect_uri: input.redirect_uri,
      expires_at: input.expires_at,
    });
  }

  async consumeOAuthState(state: string) {
    const found = this.oauthStates.get(state);
    if (!found) return null;
    this.oauthStates.delete(state);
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
    const key = `${input.tenant_id}:${input.platform}`;
    const now = new Date().toISOString();
    const existing = this.platformConnections.get(key);
    const rec: PlatformConnectionRecord = {
      id: existing?.id ?? randomUUID(),
      tenant_id: input.tenant_id,
      platform: input.platform,
      shop_domain: input.shop_domain,
      encrypted_access_token: input.encrypted_access_token,
      token_iv: input.token_iv,
      scope: input.scope,
      webhook_secret: input.webhook_secret,
      status: 'connected',
      synced_products_count: existing?.synced_products_count ?? 0,
      last_webhook_at: existing?.last_webhook_at ?? null,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    this.platformConnections.set(key, rec);
    return rec;
  }

  async getPlatformConnection(tenantId: string, platform: PlatformId): Promise<PlatformConnectionRecord | null> {
    return this.platformConnections.get(`${tenantId}:${platform}`) ?? null;
  }
}
