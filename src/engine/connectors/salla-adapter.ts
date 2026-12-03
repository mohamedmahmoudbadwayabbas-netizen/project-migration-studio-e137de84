import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SyncSnapshotRequest } from '../../shared/api-contracts.js';
import { computeActualDailyDemand } from '../retail/store-mapper.js';
import {
  WebhookSignatureError,
  readHeaderIgnoreCase,
  type NormalizedWebhookEvent,
  type StorePlatformAdapter,
} from './types.js';

interface SallaProduct {
  id: number | string;
  sku?: string | null;
  name: string;
  price?: { amount?: number };
  cost_price?: number | null;
  quantity?: number | null;
  categories?: Array<{ name?: string }>;
}

interface SallaOrderItem {
  product?: { id?: number | string; sku?: string };
  quantity: number;
}

interface SallaOrder {
  id: number | string;
  status?: { slug?: string };
  date?: { date?: string };
  items?: SallaOrderItem[];
}

const SALLA_EXCLUDED_SLUGS = new Set(['canceled', 'cancelled', 'deleted', 'refunded']);

export class SallaAdapter implements StorePlatformAdapter {
  readonly platform = 'salla' as const;

  buildOAuthUrl(_tenantId: string, redirectUri: string, state: string): string {
    const clientId = process.env['SALLA_CLIENT_ID']?.trim() || 'salla_client_id';
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'offline_access',
      state,
    });
    return `https://accounts.salla.sa/oauth2/auth?${params.toString()}`;
  }

  async exchangeCodeForToken(input: {
    code: string;
    shopDomain: string;
    redirectUri: string;
    fetchFn?: typeof fetch;
  }): Promise<{ accessToken: string; scope?: string; shopDomain: string }> {
    const fetchImpl = input.fetchFn ?? fetch;
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: process.env['SALLA_CLIENT_ID']?.trim() || 'salla_client_id',
      client_secret: process.env['SALLA_CLIENT_SECRET']?.trim() || 'salla_client_secret',
      redirect_uri: input.redirectUri,
      code: input.code,
    });
    const res = await fetchImpl('https://accounts.salla.sa/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(`Salla token exchange failed (${res.status})`);
    }
    const data = (await res.json()) as { access_token: string; scope?: string };
    return {
      accessToken: data.access_token,
      ...(data.scope !== undefined ? { scope: data.scope } : {}),
      shopDomain: input.shopDomain || 'salla.sa',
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
    const headers = {
      Authorization: `Bearer ${connection.accessToken}`,
      Accept: 'application/json',
    };

    const [prodRes, ordRes] = await Promise.all([
      fetchFn('https://api.salla.dev/admin/v2/products?per_page=100', { headers }),
      fetchFn('https://api.salla.dev/admin/v2/orders?per_page=100', { headers }),
    ]);

    if (!prodRes.ok) throw new Error(`Salla products fetch failed (${prodRes.status})`);
    if (!ordRes.ok) throw new Error(`Salla orders fetch failed (${ordRes.status})`);

    const prodJson = (await prodRes.json()) as { data: SallaProduct[] };
    const ordJson = (await ordRes.json()) as { data: SallaOrder[] };

    const validOrders = (ordJson.data ?? []).filter(
      (o) => !SALLA_EXCLUDED_SLUGS.has((o.status?.slug ?? 'completed').toLowerCase()),
    );
    const soldByProduct = new Map<string, number>();

    for (const ord of validOrders) {
      for (const item of ord.items ?? []) {
        const pid = item.product?.sku?.trim() || (item.product?.id ? String(item.product.id) : '');
        if (!pid) continue;
        soldByProduct.set(pid, (soldByProduct.get(pid) ?? 0) + Math.max(0, Number(item.quantity ?? 0)));
      }
    }

    const products = (prodJson.data ?? []).map((p) => {
      const skuId = p.sku?.trim() || String(p.id);
      const price = Math.max(0, Number(p.price?.amount ?? 0));
      const cost = p.cost_price && p.cost_price > 0 ? p.cost_price : Math.max(0.01, Math.round(price * 0.75 * 100) / 100);
      const stock = Math.max(0, Number(p.quantity ?? 0));
      const soldUnits = soldByProduct.get(skuId) ?? soldByProduct.get(String(p.id)) ?? 0;
      const stockoutDays = stock <= 0 ? Math.min(days, 7) : 0;

      const demand = computeActualDailyDemand({
        soldUnits,
        windowDays: days,
        stockoutDays,
        ordersCount: Math.max(validOrders.length, 30),
      });

      return {
        id: skuId.slice(0, 60),
        name: p.name.slice(0, 120),
        category: (p.categories?.[0]?.name || 'عام').slice(0, 60),
        supplier: 'غير محدد',
        price,
        cost,
        stock,
        dailyDemand: demand.dailyDemand,
        soldUnits,
        inboundUnits: 0,
        leadTimeDays: 4,
        moq: 0,
        volume: 1,
      };
    });

    const totalStock = products.reduce((s, p) => s + p.stock, 0);
    return {
      storeName: connection.storeName ?? (connection.shopDomain || 'متجر سلة'),
      currency: 'SAR',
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
    const sig = readHeaderIgnoreCase(headers, 'x-salla-signature');
    if (!sig) {
      throw new WebhookSignatureError('Missing X-Salla-Signature header');
    }
    const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    const a = Buffer.from(sig.trim().toLowerCase(), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new WebhookSignatureError('Invalid X-Salla-Signature');
    }

    const parsed = JSON.parse(rawBody) as {
      event?: string;
      merchant?: number;
      created_at?: string;
      data?: Record<string, unknown>;
    };
    const eventName = parsed.event ?? 'order.created';
    const data = parsed.data ?? {};
    const isCancel = eventName.includes('cancel');
    const isInventory = eventName.includes('product.updated') || eventName.includes('quantity');

    return {
      eventId: String(data['id'] ?? `salla_${Date.now()}`),
      platform: 'salla',
      eventType: isInventory ? 'inventory.updated' : isCancel ? 'order.cancelled' : 'order.created',
      skuId: String(data['sku'] ?? data['product_id'] ?? data['id'] ?? 'unknown'),
      deltaQty: isInventory ? 0 : isCancel ? Number(data['quantity'] ?? 1) : -Number(data['quantity'] ?? 1),
      ...(isInventory && data['quantity'] !== undefined ? { absoluteStock: Number(data['quantity']) } : {}),
      occurredAt: parsed.created_at ?? new Date().toISOString(),
      raw: parsed as Record<string, unknown>,
    };
  }
}
