// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryDecisionRepository } from '../../engine/repository.js';
import type { OntologyGraph } from '../../engine/schema.js';
import { createDecisionEngineServer } from '../../engine/server.js';
import { ForbiddenError, assertAdminRole } from '../../lib/retail.functions.js';

const ADMIN_KEY = 'super-secret-engine-key-2026';

const sha256 = (raw: string) => createHash('sha256').update(raw, 'utf8').digest('hex');

const SAMPLE_GRAPH: OntologyGraph = {
  resources: [{ id: 'cash', unit: 'EGP', initial_capacity: 1000 }],
  activities: [
    {
      id: 'sell_a',
      inputs: { cash: 10 },
      outputs: {},
      objective_coeff: 25,
      upper_bound: 50,
    },
  ],
  horizon_periods: 1,
};

describe('Phase 1: Engine HTTP Security, Multi-Tenancy & Atomicity', () => {
  it('allows GET /api/health publicly while returning 401 on all other /api/* routes without a key', async () => {
    const repo = new InMemoryDecisionRepository();
    const handler = createDecisionEngineServer(repo);

    const apiHealth = await handler(new Request('http://localhost/api/health'));
    expect(apiHealth.status).toBe(200);
    expect(await apiHealth.json()).toEqual({ status: 'ok' });

    const tenantsRes = await handler(new Request('http://localhost/api/tenants'));
    expect(tenantsRes.status).toBe(401);

    const statusRes = await handler(new Request('http://localhost/api/demo/status'));
    expect(statusRes.status).toBe(401);
  });

  it('returns 401 for missing, invalid, or revoked tenant API keys', async () => {
    const repo = new InMemoryDecisionRepository();
    await repo.createTenant({ id: 't1', name: 'Store 1', environment: 'live' }, SAMPLE_GRAPH);
    const revokedRaw = 'de_live_revoked_token_123';
    repo.registerTenantApiKey({
      tenant_id: 't1',
      key_prefix: 'de_live_',
      key_hash: sha256(revokedRaw),
      environment: 'live',
      revoked_at: new Date().toISOString(),
    });

    const handler = createDecisionEngineServer(repo, undefined, { apiKey: ADMIN_KEY });

    expect((await handler(new Request('http://localhost/api/tenants/t1/graph'))).status).toBe(401);
    expect(
      (
        await handler(
          new Request('http://localhost/api/tenants/t1/graph', {
            headers: { Authorization: 'Bearer wrong-key' },
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await handler(
          new Request('http://localhost/api/tenants/t1/graph', {
            headers: { Authorization: `Bearer ${revokedRaw}` },
          }),
        )
      ).status,
    ).toBe(401);
  });

  it('returns 403 on cross-tenant access and when a test key attempts to mutate live tenant data', async () => {
    const repo = new InMemoryDecisionRepository();
    await repo.createTenant({ id: 't1', name: 'Live Store', environment: 'live' }, SAMPLE_GRAPH);
    await repo.createTenant({ id: 't2', name: 'Other Store', environment: 'live' }, SAMPLE_GRAPH);

    const liveKey = 'de_live_t1_secret_abc';
    const testKey = 'de_test_t1_secret_xyz';
    repo.registerTenantApiKey({
      tenant_id: 't1',
      key_prefix: 'de_live_',
      key_hash: sha256(liveKey),
      environment: 'live',
    });
    repo.registerTenantApiKey({
      tenant_id: 't1',
      key_prefix: 'de_test_',
      key_hash: sha256(testKey),
      environment: 'test',
    });

    const handler = createDecisionEngineServer(repo, undefined, { apiKey: ADMIN_KEY });

    const ownGet = await handler(
      new Request('http://localhost/api/tenants/t1/graph', {
        headers: { Authorization: `Bearer ${liveKey}` },
      }),
    );
    expect(ownGet.status).toBe(200);

    const crossGet = await handler(
      new Request('http://localhost/api/tenants/t2/graph', {
        headers: { Authorization: `Bearer ${liveKey}` },
      }),
    );
    expect(crossGet.status).toBe(403);

    const testWriteToLive = await handler(
      new Request('http://localhost/api/tenants/t1/mutations', {
        method: 'POST',
        headers: { Authorization: `Bearer ${testKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mutations: [] }),
      }),
    );
    expect(testWriteToLive.status).toBe(403);
  });

  it('returns 413 when request body exceeds 1MB', async () => {
    const repo = new InMemoryDecisionRepository();
    const handler = createDecisionEngineServer(repo, undefined, { apiKey: ADMIN_KEY });
    const huge = JSON.stringify({ pad: 'a'.repeat(1024 * 1024 + 64) });

    const res = await handler(
      new Request('http://localhost/api/tenants', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ADMIN_KEY}`,
          'Content-Type': 'application/json',
        },
        body: huge,
      }),
    );
    expect(res.status).toBe(413);
  });

  it('returns 429 when rate limit or daily LLM usage cap is exceeded', async () => {
    const repo = new InMemoryDecisionRepository();
    await repo.createTenant({ id: 't1', name: 'Store 1', environment: 'live' }, SAMPLE_GRAPH);
    const handler = createDecisionEngineServer(repo, undefined, {
      apiKey: ADMIN_KEY,
      rateLimit: { maxRequests: 2, windowMs: 60_000 },
    });
    const req = () =>
      new Request('http://localhost/api/tenants/t1/graph', {
        headers: { Authorization: `Bearer ${ADMIN_KEY}`, 'x-forwarded-for': '203.0.113.10' },
      });

    expect((await handler(req())).status).toBe(200);
    expect((await handler(req())).status).toBe(200);
    expect((await handler(req())).status).toBe(429);

    const mockLlm = {
      completeJson: async () => ({ mode: 'explain', reason: 'test' }),
      completeText: async () => 'شرح مختصر',
    };
    const llmHandler = createDecisionEngineServer(repo, mockLlm, {
      apiKey: ADMIN_KEY,
      llmDailyLimit: 1,
      rateLimit: { maxRequests: 20, windowMs: 60_000 },
    });
    const solveReq = () =>
      new Request('http://localhost/api/tenants/t1/solve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

    expect((await llmHandler(solveReq())).status).toBe(200);
    expect((await llmHandler(solveReq())).status).toBe(429);
  });

  it('returns 500 with generic message on unexpected errors without leaking details', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const repo = new InMemoryDecisionRepository();
    vi.spyOn(repo, 'getActiveGraph').mockRejectedValueOnce(new Error('SECRET_DB_DSN=postgres://admin:pw@db'));
    const handler = createDecisionEngineServer(repo, undefined, { apiKey: ADMIN_KEY });

    const res = await handler(
      new Request('http://localhost/api/tenants/demo-1/graph', {
        headers: { Authorization: `Bearer ${ADMIN_KEY}` },
      }),
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('SECRET_DB_DSN');
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('approves decisions atomically with audit trail and versions graphs atomically', async () => {
    const repo = new InMemoryDecisionRepository();
    await repo.createTenant({ id: 't1', name: 'Store 1' }, SAMPLE_GRAPH);
    const snap = await repo.saveSnapshot('t1', {
      tenant_id: 't1',
      timestamp: new Date().toISOString(),
      resource_states: {},
      activity_states: {},
    });
    const run = await repo.saveSolverRun({
      tenant_id: 't1',
      graph_version: 1,
      snapshot_id: snap.id,
      status: 'optimal',
      objective_value: 100,
      solution_json: {
        status: 'optimal',
        objective_value: 100,
        activities: { sell_a: [4] },
        activity_indicators: { sell_a: [1] },
        shadow_prices: { cash: [2.5] },
      },
      bottlenecks_json: [],
      duration_ms: 5,
    });
    await repo.saveDecisions([
      {
        id: 'dec-1',
        tenant_id: 't1',
        run_id: run.id,
        activity_id: 'sell_a',
        period: 0,
        recommended_quantity: 4,
        expected_profit_contribution: 100,
        explanation_text: null,
        status: 'pending',
        webhook_payload: {
          event: 'decision.proposed',
          decision_id: 'dec-1',
          tenant_id: 't1',
          activity_id: 'sell_a',
          period: 0,
          recommended_quantity: 4,
          expected_profit_contribution: 100,
          run_id: run.id,
          timestamp: new Date().toISOString(),
        },
        created_at: new Date().toISOString(),
        decided_at: null,
      },
    ]);

    const decided = await repo.decide('t1', 'dec-1', 'approve');
    expect(decided.status).toBe('approved');
    expect(repo.getAuditLog('t1')).toHaveLength(1);
    await expect(repo.decide('t1', 'dec-1', 'reject')).rejects.toThrow();

    const v2 = await repo.saveGraphVersion('t1', SAMPLE_GRAPH);
    expect(v2.version).toBe(2);
    expect(v2.is_active).toBe(true);
    expect((await repo.getActiveGraph('t1'))?.version).toBe(2);
  });
});

describe('retail server functions admin authorization', () => {
  it('throws 403 ForbiddenError when has_role returns false or errors', async () => {
    await expect(
      assertAdminRole({ rpc: async () => ({ data: false, error: null }) }, 'user-123'),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      assertAdminRole({ rpc: async () => ({ data: null, error: { message: 'db error' } }) }, 'user-123'),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      assertAdminRole({ rpc: async () => ({ data: true, error: null }) }, 'admin-123'),
    ).resolves.toBeUndefined();
  });
});
