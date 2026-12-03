// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createDecisionEngineClient } from '../../../packages/sdk/src/index.js';
import { InMemoryDecisionRepository } from '../../engine/repository.js';
import {
  UngroundedConstraintNumberError,
  translateMerchantConstraint,
} from '../../engine/retail/constraint-translator.js';
import { createDecisionEngineServer } from '../../engine/server.js';
import { SsrfValidationError, signWebhookPayload, validateWebhookUrl } from '../../engine/webhooks.js';

const sha256 = (raw: string) => createHash('sha256').update(raw, 'utf8').digest('hex');
const ADMIN_KEY = 'admin-secret-key-v1';

describe('Phase 5: Closed-Loop REST API v1, Webhooks, SDK & AI Constraint Translator', () => {
  it('supersedes older pending decisions when a new snapshot run is synced and supports Idempotency-Key + purchase_orders', async () => {
    const repo = new InMemoryDecisionRepository();
    const liveKey = 'de_live_store1_token';
    await repo.createTenant(
      { id: 'store-1', name: 'متجر النور', environment: 'live' },
      {
        resources: [{ id: 'cash', unit: 'EGP', initial_capacity: 1000 }],
        activities: [{ id: 'a1', inputs: { cash: 10 }, outputs: {}, objective_coeff: 20, upper_bound: 50 }],
        horizon_periods: 1,
      },
    );
    repo.registerTenantApiKey({
      tenant_id: 'store-1',
      key_prefix: 'de_live_',
      key_hash: sha256(liveKey),
      environment: 'live',
    });

    const handler = createDecisionEngineServer(repo, undefined, { apiKey: ADMIN_KEY });
    const sdk = createDecisionEngineClient({
      baseUrl: 'http://localhost',
      apiKey: liveKey,
      fetchImpl: (input, init) => handler(new Request(String(input), init)),
    });

    const payload = {
      storeName: 'متجر النور',
      currency: 'EGP',
      cash: 50000,
      horizonDays: 30,
      warehouseCapacity: 5000,
      products: [
        {
          id: 'SKU-A',
          name: 'شاحن سريع',
          supplier: 'البركة',
          price: 450,
          cost: 250,
          stock: 10,
          dailyDemand: 10,
          leadTimeDays: 5,
          moq: 20,
        },
      ],
    };

    const run1 = await sdk.store.syncSnapshot<{ runId: string; decisions: Array<{ id: string }> }>(payload, {
      idempotencyKey: 'sync-key-1',
    });
    const run1Repeat = await sdk.store.syncSnapshot<{ runId: string }>(payload, {
      idempotencyKey: 'sync-key-1',
    });
    expect(run1Repeat.runId).toBe(run1.runId);

    // Trigger a second run -> older pending decisions from run1 must be superseded
    const run2 = await sdk.store.syncSnapshot<{ runId: string; decisions: Array<{ id: string }> }>(payload, {
      idempotencyKey: 'sync-key-2',
    });
    expect(run2.runId).not.toBe(run1.runId);

    const run1Decisions = await repo.listDecisions('store-1', { run_id: run1.runId });
    expect(run1Decisions.every((d) => d.status === 'superseded')).toBe(true);

    const buyDecision = run2.decisions[0]!;
    const decided = await sdk.decisions.decide<{
      decision: { status: string };
      purchaseOrder: { id: string; ordered_qty: number } | null;
    }>(
      buyDecision.id,
      { action: 'approve', approvedQty: 150, actorId: 'owner-1' },
      { idempotencyKey: 'decide-key-1' },
    );
    expect(decided.decision.status).toBe('approved');
    expect(decided.purchaseOrder?.ordered_qty).toBe(150);

    // Repeating with the same Idempotency-Key returns cached PO without duplicating
    await sdk.decisions.decide(
      buyDecision.id,
      { action: 'approve', approvedQty: 150, actorId: 'owner-1' },
      { idempotencyKey: 'decide-key-1' },
    );
    expect(repo.getPurchaseOrders('store-1')).toHaveLength(1);
  });

  it('blocks SSRF internal/private webhook URLs and allows valid external HTTPS URLs', () => {
    const blocked = [
      'http://example.com/hook',
      'https://localhost/hook',
      'https://127.0.0.1/hook',
      'https://10.0.0.5/hook',
      'https://172.16.0.10/hook',
      'https://192.168.1.50/hook',
      'https://169.254.169.254/latest/meta-data',
    ];
    for (const url of blocked) {
      expect(() => validateWebhookUrl(url)).toThrow(SsrfValidationError);
    }

    expect(validateWebhookUrl('https://merchant.example.com/webhooks/qarar').hostname).toBe(
      'merchant.example.com',
    );
  });

  it('verifies HMAC-SHA256 webhook signatures in @decision-engine/sdk and rejects tampered payloads', async () => {
    const secret = 'whsec_test_super_secret_123456';
    const rawBody = JSON.stringify({ event: 'decision.approved', decision_id: 'd1', ordered_qty: 100 });
    const sigHeader = signWebhookPayload(rawBody, secret);

    const sdk = createDecisionEngineClient({ baseUrl: 'https://api.example.com', apiKey: 'de_test_123' });
    const verified = await sdk.webhooks.verifyAndParse<{ event: string; ordered_qty: number }>(
      rawBody,
      sigHeader,
      secret,
    );
    expect(verified.event).toBe('decision.approved');
    expect(verified.ordered_qty).toBe(100);

    await expect(
      sdk.webhooks.verifyAndParse(rawBody.replace('100', '999'), sigHeader, secret),
    ).rejects.toThrow();
  });

  it('translates Arabic merchant constraints to Zod ProposedConstraint and rejects ungrounded LLM numbers', async () => {
    const mockLlm = {
      completeJson: async (_sys: string, user: string) => {
        if (user.includes('40 ألف')) {
          return {
            type: 'cash_cap',
            maxCash: 40000,
            expiresAt: '2026-12-10T00:00:00.000Z',
            reason: 'سقف الكاش المتاح 40 ألف جنيه',
          };
        }
        return {
          type: 'supplier_block',
          supplierName: 'مورد الألبان',
          expiresAt: '2026-12-10T00:00:00.000Z',
          reason: 'إيقاف مؤقت لمدة أسبوع',
        };
      },
      completeText: async () => '',
    };

    const cashProp = await translateMerchantConstraint(mockLlm, 'سقف الكاش المتاح 40 ألف جنيه', ['مورد الألبان']);
    expect(cashProp.status).toBe('pending_confirmation');
    expect(cashProp.constraint.type).toBe('cash_cap');
    if (cashProp.constraint.type === 'cash_cap') {
      expect(cashProp.constraint.maxCash).toBe(40000);
    }

    const blockProp = await translateMerchantConstraint(mockLlm, 'امنع الشراء من مورد الألبان لمدة أسبوع', [
      'مورد الألبان',
    ]);
    expect(blockProp.constraint.type).toBe('supplier_block');

    // Number Guard: LLM hallucinates 99999 when merchant said 50 ألف
    const hallucinatingLlm = {
      completeJson: async () => ({
        type: 'cash_cap',
        maxCash: 99999,
        expiresAt: '2026-12-10T00:00:00.000Z',
        reason: 'hallucinated',
      }),
      completeText: async () => '',
    };
    await expect(
      translateMerchantConstraint(hallucinatingLlm, 'سقف الكاش 50 ألف جنيه', []),
    ).rejects.toBeInstanceOf(UngroundedConstraintNumberError);
  });
});
