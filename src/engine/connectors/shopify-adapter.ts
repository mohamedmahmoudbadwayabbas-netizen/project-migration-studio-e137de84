import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SyncSnapshotRequest } from '../../shared/api-contracts.js';
import { computeActualDailyDemand } from '../retail/store-mapper.js';
import {
  WebhookSignatureError,
  readHeaderIgnoreCase,
  type NormalizedWebhookEvent,
  type StorePlatformAdapter,
} from './types.js';

interface ShopifyVariant {
  id: number | string;
  sku?: string | null;
  price: string;
  inventory_quantity?: number | null;
}

interface ShopifyProduct {
  id: number | string;
  title: string;
  product_type?: string;
  vendor?: string;
  variants?: ShopifyVariant[];
}

interface ShopifyOrderLine {
  product_id?: number | string | null;
  variant_id?: number | string | null;
  quantity: number;
}

interface ShopifyOrder {
  id: number | string;
  cancelled_at?: string | null;
  financial_status?: string | null;
  created_at?: string;
  line_items?: ShopifyOrderLine[];
}

function normalizeShopDomain(raw: string | undefined): string {
  const clean = (raw ?? 'demo-store.myshopify.com').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(clean) && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(clean)) {
    throw new Error(`Invalid Shopify shop domain: ${clean}`);
  }
  return clean;
}

export class ShopifyAdapter implements StorePlatformAdapter {
  readonly platform = 'shopify' as const;

  buildOAuthUrl(_tenantId: string, redirectUri: string, state: string, shopDomain?: string): string {
    const shop = normalizeShopDomain(shopDomain);
    const clientId = process.env['SHOPIFY_CLIENT_ID']?.trim() || 'shopify_client_id';
    const params = new URLSearchParams({
      client_id: clientId,
      scope: 'read_products,read_orders,read_inventory',
      redirect_uri: redirectUri,
      state,
    });
    return `https://${shop}/admin/oauth/authorize?${params.toString()}`;
  }

  async exchangeCodeForToken(input: {
    code: string;
    shopDomain: string;
    redirectUri: string;
    fetchFn?: typeof fetch;
  }): Promise<{ accessToken: string; scope?: string; shopDomain: string }> {
    const shop = normalizeShopDomain(input.shopDomain);
    const fetchImpl = input.fetchFn ?? fetch;
    const res = await fetchImpl(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: process.env['SHOPIFY_CLIENT_ID']?.trim() || 'shopify_client_id',
        client_secret: process.env['SHOPIFY_CLIENT_SECRET']?.trim() || 'shopify_client_secret',
        code: input.code,
      }),
    });
    if (!res.ok) {
      throw new Error(`Shopify token exchange failed (${res.status})`);
    }
    const data = (await res.json()) as { access_token: string; scope?: string };
    return {
      accessToken: data.access_token,
      ...(data.scope !== undefined ? { scope: data.scope } : {}),
      shopDomain: shop,
    };
  }

  async fetchHistoricalSnapshot(
    connection: {
      shopDomain: string;
      accessToken: string;
      storeName?: string;
      cash?: number;
      warehouseCapacity?: number;
    },
    days = 90,
    fetchFn: typeof fetch = fetch,
  ): Promise<SyncSnapshotRequest> {
    const shop = normalizeShopDomain(connection.shopDomain);
    const headers = {
      'X-Shopify-Access-Token': connection.accessToken,
      'Content-Type': 'application/json',
    };
    const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();

    const [prodRes, ordRes] = await Promise.all([
      fetchFn(`https://${shop}/admin/api/2025-01/products.json?limit=250`, { headers }),
      fetchFn(
        `https://${shop}/admin/api/2025-01/orders.json?status=any&created_at_min=${encodeURIComponent(sinceIso)}&limit=250`,
        { headers },
      ),
    ]);

    if (!prodRes.ok) throw new Error(`Shopify products fetch failed (${prodRes.status})`);
    if (!ordRes.ok) throw new Error(`Shopify orders fetch failed (${ordRes.status})`);

    const prodJson = (await prodRes.json()) as { products: ShopifyProduct[] };
    const ordJson = (await ordRes.json()) as { orders: ShopifyOrder[] };

    const validOrders = (ordJson.orders ?? []).filter(
      (o) => !o.cancelled_at && o.financial_status !== 'voided' && o.financial_status !== 'refunded',
    );
    const soldByVariant = new Map<string, number>();
    const soldByProduct = new Map<string, number>();

    for (const ord of validOrders) {
      for (const line of ord.line_items ?? []) {
        const qty = Math.max(0, Number(line.quantity ?? 0));
        if (line.variant_id) {
          const vk = String(line.variant_id);
          soldByVariant.set(vk, (soldByVariant.get(vk) ?? 0) + qty);
        }
        if (line.product_id) {
          const pk = String(line.product_id);
          soldByProduct.set(pk, (soldByProduct.get(pk) ?? 0) + qty);
        }
      }
    }

    const products = (prodJson.products ?? []).map((p) => {
      const v = p.variants?.[0];
      const skuId = v?.sku?.trim() || String(v?.id ?? p.id);
      const price = Math.max(0, Number(v?.price ?? 0));
      const stock = Math.max(0, Number(v?.inventory_quantity ?? 0));
      const soldUnits =
        (v?.id ? soldByVariant.get(String(v.id)) : undefined) ?? soldByProduct.get(String(p.id)) ?? 0;
      const stockoutDays = stock <= 0 ? Math.min(days, 7) : 0;
      const demand = computeActualDailyDemand({
        soldUnits,
        windowDays: days,
        stockoutDays,
        ordersCount: Math.max(validOrders.length, 30),
      });

      return {
        id: skuId.slice(0, 60),
        name: p.title.slice(0, 120),
        category: (p.product_type || 'عام').slice(0, 60),
        supplier: (p.vendor || 'غير محدد').slice(0, 80),
        price,
        cost: Math.max(0.01, Math.round(price * 0.72 * 100) / 100),
        stock,
        dailyDemand: demand.dailyDemand,
        soldUnits,
        inboundUnits: 0,
        leadTimeDays: 5,
        moq: 0,
        volume: 1,
      };
    });

    const totalStock = products.reduce((s, p) => s + p.stock, 0);
    return {
      storeName: connection.storeName ?? shop,
      currency: 'USD',
      cash: connection.cash ?? 50000,
      horizonDays: 30,
      warehouseCapacity: connection.warehouseCapacity ?? Math.max(100, totalStock * 3),
      products,
    };
  }

  verifyAndNormalizeWebhook(
    headers: Record<string, string | undefined>,
    rawBody: string,
    secret: string,
  ): NormalizedWebhookEvent {
    const hmacHeader = readHeaderIgnoreCase(headers, 'x-shopify-hmac-sha256');
    if (!hmacHeader) {
      throw new WebhookSignatureError('Missing X-Shopify-Hmac-Sha256 header');
    }
    const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
    const a = Buffer.from(hmacHeader.trim(), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new WebhookSignatureError('Invalid X-Shopify-Hmac-Sha256 signature');
    }

    const topic = readHeaderIgnoreCase(headers, 'x-shopify-topic') ?? 'orders/create';
    const eventId = readHeaderIgnoreCase(headers, 'x-shopify-webhook-id') ?? `shopify_${Date.now()}`;
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;

    if (topic.includes('inventory')) {
      const avail = Number(parsed['available'] ?? 0);
      return {
        eventId,
        platform: 'shopify',
        eventType: 'inventory.updated',
        skuId: String(parsed['inventory_item_id'] ?? 'unknown'),
        deltaQty: 0,
        absoluteStock: Number.isFinite(avail) ? avail : 0,
        occurredAt: new Date().toISOString(),
        raw: parsed,
      };
    }

    const lines = Array.isArray(parsed['line_items']) ? (parsed['line_items'] as ShopifyOrderLine[]) : [];
    const firstLine = lines[0];
    const isCancel = topic.includes('cancel');
    return {
      eventId,
      platform: 'shopify',
      eventType: isCancel ? 'order.cancelled' : 'order.created',
      skuId: String(firstLine?.variant_id ?? firstLine?.product_id ?? parsed['id'] ?? 'unknown'),
      deltaQty: isCancel ? Number(firstLine?.quantity ?? 0) : -Number(firstLine?.quantity ?? 0),
      occurredAt: String(parsed['created_at'] ?? new Date().toISOString()),
      raw: parsed,
    };
  }
}
