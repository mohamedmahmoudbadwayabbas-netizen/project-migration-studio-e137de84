// @vitest-environment node
import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SallaAdapter } from '../../engine/connectors/salla-adapter.js';
import { ShopifyAdapter } from '../../engine/connectors/shopify-adapter.js';
import { WebhookSignatureError } from '../../engine/connectors/types.js';
import { InMemoryDecisionRepository } from '../../engine/repository.js';
import { createDecisionEngineServer } from '../../engine/server.js';
import { SyncSnapshotRequestSchema } from '../../shared/api-contracts.js';

describe('Omnichannel Platform Connectors (Shopify, Salla, Inbound Webhooks)', () => {
  it('converts Shopify catalog and non-cancelled orders into SyncSnapshotRequest', async () => {
    const adapter = new ShopifyAdapter();
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/products.json')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                id: 101,
                title: 'شاحن أنكر 30 واط',
                product_type: 'شواحن',
                vendor: 'البركة',
                variants: [{ id: 1001, sku: 'ANK-30W', price: '450.00', inventory_quantity: 20 }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          orders: [
            { id: 1, cancelled_at: null, financial_status: 'paid', line_items: [{ variant_id: 1001, quantity: 90 }] },
            { id: 2, cancelled_at: '2026-12-01T00:00:00Z', financial_status: 'voided', line_items: [{ variant_id: 1001, quantity: 500 }] },
          ],
        }),
        { status: 200 },
      );
    };

    const snapshot = await adapter.fetchHistoricalSnapshot(
      { shopDomain: 'demo-store.myshopify.com', accessToken: 'shpat_test_123' },
      90,
      mockFetch,
    );

    const parsed = SyncSnapshotRequestSchema.parse(snapshot);
    expect(parsed.products).toHaveLength(1);
    expect(parsed.products[0]!.id).toBe('ANK-30W');
    // Cancelled order (500 units) excluded => 90 units / 90 days = 1/day
    expect(parsed.products[0]!.soldUnits).toBe(90);
    expect(parsed.products[0]!.dailyDemand).toBe(1);
  });

  it('converts Salla catalog and excludes canceled orders into SyncSnapshotRequest', async () => {
    const adapter = new SallaAdapter();
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/products')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 501,
                sku: 'SAL-OLV',
                name: 'زيت زيتون سلة',
                price: { amount: 200 },
                cost_price: 120,
                quantity: 15,
                categories: [{ name: 'زيوت' }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: [
            { id: 11, status: { slug: 'completed' }, items: [{ product: { sku: 'SAL-OLV' }, quantity: 180 }] },
            { id: 12, status: { slug: 'canceled' }, items: [{ product: { sku: 'SAL-OLV' }, quantity: 999 }] },
          ],
        }),
        { status: 200 },
      );
    };

    const snapshot = await adapter.fetchHistoricalSnapshot(
      { shopDomain: 'salla.sa/demo-store', accessToken: 'salla_tok_123' },
      90,
      mockFetch,
    );

    const parsed = SyncSnapshotRequestSchema.parse(snapshot);
    expect(parsed.currency).toBe('SAR');
    expect(parsed.products[0]!.soldUnits).toBe(180);
    expect(parsed.products[0]!.dailyDemand).toBe(2);
  });

  it('verifies Shopify & Salla HMAC signatures and rejects forged inbound webhooks with 401', async () => {
    const shopify = new ShopifyAdapter();
    const secret = 'shpss_secret_key_2026';
    const rawBody = JSON.stringify({ id: 9001, line_items: [{ variant_id: 1001, quantity: 3 }] });
    const validShopifyHmac = createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');

    const ev = shopify.verifyAndNormalizeWebhook(
      { 'X-Shopify-Hmac-Sha256': validShopifyHmac, 'X-Shopify-Topic': 'orders/create', 'X-Shopify-Webhook-Id': 'wh-1' },
      rawBody,
      secret,
    );
    expect(ev.platform).toBe('shopify');
    expect(ev.deltaQty).toBe(-3);

    expect(() =>
      shopify.verifyAndNormalizeWebhook({ 'X-Shopify-Hmac-Sha256': 'forged_sig' }, rawBody, secret),
    ).toThrow(WebhookSignatureError);

    // End-to-end server route test for POST /api/v1/webhooks/inbound/salla
    const repo = new InMemoryDecisionRepository();
    const sallaSecret = 'salla_wh_secret_99';
    const sallaBody = JSON.stringify({ event: 'order.created', data: { id: 77, sku: 'SAL-OLV', quantity: 2 } });
    const validSallaHmac = createHmac('sha256', sallaSecret).update(sallaBody, 'utf8').digest('hex');

    const handler = createDecisionEngineServer(repo, undefined, { apiKey: sallaSecret });

    const badRes = await handler(
      new Request('http://localhost/api/v1/webhooks/inbound/salla', {
        method: 'POST',
        headers: { 'x-salla-signature': createHash('sha256').update('bad').digest('hex') },
        body: sallaBody,
      }),
    );
    expect(badRes.status).toBe(401);

    const okRes = await handler(
      new Request('http://localhost/api/v1/webhooks/inbound/salla', {
        method: 'POST',
        headers: { 'x-salla-signature': validSallaHmac },
        body: sallaBody,
      }),
    );
    expect(okRes.status).toBe(200);
  });
});
