import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SyncSnapshotRequest } from '../../shared/api-contracts.js';
import {
  WebhookSignatureError,
  readHeaderIgnoreCase,
  type NormalizedWebhookEvent,
  type StorePlatformAdapter,
} from './types.js';

export class ZidAdapter implements StorePlatformAdapter {
  readonly platform = 'zid' as const;

  buildOAuthUrl(_tenantId: string, redirectUri: string, state: string): string {
    const clientId = process.env['ZID_CLIENT_ID']?.trim() || 'zid_client_id';
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      state,
    });
    return `https://oauth.zid.sa/oauth/authorize?${params.toString()}`;
  }

  async exchangeCodeForToken(input: {
    code: string;
    shopDomain: string;
    redirectUri: string;
    fetchFn?: typeof fetch;
  }): Promise<{ accessToken: string; scope?: string; shopDomain: string }> {
    const fetchImpl = input.fetchFn ?? fetch;
    const res = await fetchImpl('https://oauth.zid.sa/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: process.env['ZID_CLIENT_ID']?.trim() || 'zid_client_id',
        client_secret: process.env['ZID_CLIENT_SECRET']?.trim() || 'zid_client_secret',
        redirect_uri: input.redirectUri,
        code: input.code,
      }),
    });
    if (!res.ok) throw new Error(`Zid token exchange failed (${res.status})`);
    const data = (await res.json()) as { access_token: string; scope?: string };
    return {
      accessToken: data.access_token,
      ...(data.scope !== undefined ? { scope: data.scope } : {}),
      shopDomain: input.shopDomain || 'zid.sa',
    };
  }

  async fetchHistoricalSnapshot(
    connection: { shopDomain: string; accessToken: string; storeName?: string; cash?: number; warehouseCapacity?: number },
    _days = 90,
    fetchFn: typeof fetch = fetch,
  ): Promise<SyncSnapshotRequest> {
    const res = await fetchFn('https://api.zid.sa/v1/managers/store/products/', {
      headers: { Authorization: `Bearer ${connection.accessToken}` },
    });
    if (!res.ok) throw new Error(`Zid products fetch failed (${res.status})`);
    const data = (await res.json()) as {
      results?: Array<{ id: string; sku?: string; name?: { ar?: string; en?: string }; price?: number; quantity?: number }>;
    };
    const products = (data.results ?? []).map((p) => {
      const price = Math.max(0, Number(p.price ?? 0));
      return {
        id: (p.sku || p.id).slice(0, 60),
        name: (p.name?.ar ?? p.name?.en ?? p.id).slice(0, 120),
        category: 'عام',
        supplier: 'غير محدد',
        price,
        cost: Math.max(0.01, Math.round(price * 0.75 * 100) / 100),
        stock: Math.max(0, Number(p.quantity ?? 0)),
        dailyDemand: 0,
        soldUnits: 0,
        inboundUnits: 0,
        leadTimeDays: 4,
        moq: 0,
        volume: 1,
      };
    });
    return {
      storeName: connection.storeName ?? (connection.shopDomain || 'متجر زد'),
      currency: 'SAR',
      cash: connection.cash ?? 50000,
      horizonDays: 30,
      warehouseCapacity: connection.warehouseCapacity ?? Math.max(100, products.length * 100),
      products: products.length > 0 ? products : [{ id: 'ZID-EMPTY', name: 'منتج مبدئي', category: 'عام', supplier: 'غير محدد', price: 100, cost: 70, stock: 0, dailyDemand: 0, soldUnits: 0, inboundUnits: 0, leadTimeDays: 4, moq: 0, volume: 1 }],
    };
  }

  verifyAndNormalizeWebhook(
    headers: Record<string, string | undefined>,
    rawBody: string,
    secret: string,
  ): NormalizedWebhookEvent {
    const sig = readHeaderIgnoreCase(headers, 'x-zid-signature');
    if (!sig) throw new WebhookSignatureError('Missing X-Zid-Signature header');
    const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    const a = Buffer.from(sig.trim().toLowerCase(), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new WebhookSignatureError('Invalid X-Zid-Signature');
    }
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    return {
      eventId: String(parsed['id'] ?? `zid_${Date.now()}`),
      platform: 'zid',
      eventType: 'order.created',
      skuId: String(parsed['sku'] ?? parsed['id'] ?? 'unknown'),
      deltaQty: -Number(parsed['quantity'] ?? 1),
      occurredAt: new Date().toISOString(),
      raw: parsed,
    };
  }
}

export class WooCommerceAdapter implements StorePlatformAdapter {
  readonly platform = 'woocommerce' as const;

  buildOAuthUrl(_tenantId: string, redirectUri: string, state: string, shopDomain?: string): string {
    const clean = (shopDomain ?? 'store.example.com').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    const params = new URLSearchParams({
      app_name: 'Qarar Decision Engine',
      scope: 'read_write',
      user_id: state,
      return_url: redirectUri,
      callback_url: redirectUri,
    });
    return `https://${clean}/wc-auth/v1/authorize?${params.toString()}`;
  }

  async exchangeCodeForToken(input: {
    code: string;
    shopDomain: string;
    redirectUri: string;
  }): Promise<{ accessToken: string; scope?: string; shopDomain: string }> {
    return {
      accessToken: input.code,
      scope: 'read_write',
      shopDomain: input.shopDomain,
    };
  }

  async fetchHistoricalSnapshot(
    connection: { shopDomain: string; accessToken: string; storeName?: string; cash?: number; warehouseCapacity?: number },
    _days = 90,
    fetchFn: typeof fetch = fetch,
  ): Promise<SyncSnapshotRequest> {
    const clean = connection.shopDomain.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    const res = await fetchFn(`https://${clean}/wp-json/wc/v3/products?per_page=100`, {
      headers: { Authorization: `Bearer ${connection.accessToken}` },
    });
    if (!res.ok) throw new Error(`WooCommerce products fetch failed (${res.status})`);
    const list = (await res.json()) as Array<{ id: number; sku?: string; name: string; price?: string; stock_quantity?: number | null }>;
    const products = list.map((p) => {
      const price = Math.max(0, Number(p.price ?? 0));
      return {
        id: (p.sku || String(p.id)).slice(0, 60),
        name: p.name.slice(0, 120),
        category: 'عام',
        supplier: 'غير محدد',
        price,
        cost: Math.max(0.01, Math.round(price * 0.72 * 100) / 100),
        stock: Math.max(0, Number(p.stock_quantity ?? 0)),
        dailyDemand: 0,
        soldUnits: 0,
        inboundUnits: 0,
        leadTimeDays: 5,
        moq: 0,
        volume: 1,
      };
    });
    return {
      storeName: connection.storeName ?? clean,
      currency: 'USD',
      cash: connection.cash ?? 50000,
      horizonDays: 30,
      warehouseCapacity: connection.warehouseCapacity ?? Math.max(100, products.length * 100),
      products: products.length > 0 ? products : [{ id: 'WC-EMPTY', name: 'Sample Product', category: 'عام', supplier: 'غير محدد', price: 100, cost: 70, stock: 0, dailyDemand: 0, soldUnits: 0, inboundUnits: 0, leadTimeDays: 5, moq: 0, volume: 1 }],
    };
  }

  verifyAndNormalizeWebhook(
    headers: Record<string, string | undefined>,
    rawBody: string,
    secret: string,
  ): NormalizedWebhookEvent {
    const sig = readHeaderIgnoreCase(headers, 'x-wc-webhook-signature');
    if (!sig) throw new WebhookSignatureError('Missing X-WC-Webhook-Signature header');
    const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
    const a = Buffer.from(sig.trim(), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new WebhookSignatureError('Invalid X-WC-Webhook-Signature');
    }
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    return {
      eventId: readHeaderIgnoreCase(headers, 'x-wc-webhook-delivery-id') ?? `wc_${Date.now()}`,
      platform: 'woocommerce',
      eventType: 'order.created',
      skuId: String(parsed['sku'] ?? parsed['id'] ?? 'unknown'),
      deltaQty: -Number(parsed['quantity'] ?? 1),
      occurredAt: new Date().toISOString(),
      raw: parsed,
    };
  }
}
