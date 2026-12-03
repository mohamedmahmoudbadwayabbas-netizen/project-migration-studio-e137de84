export interface DecisionEngineClientOptions {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
}

export interface SyncProductPayload {
  id: string;
  name: string;
  category?: string;
  supplier?: string;
  price: number;
  cost: number;
  stock: number;
  dailyDemand: number;
  soldUnits?: number;
  inboundUnits?: number;
  leadTimeDays?: number;
  moq?: number;
  volume?: number;
  shelfLifeDays?: number;
  batches?: Array<{ batchId: string; quantity: number; expiresInDays: number }>;
}

export interface SyncSnapshotPayload {
  storeName: string;
  currency?: string;
  cash: number;
  horizonDays?: number;
  warehouseCapacity: number;
  holdingRatePerMonth?: number;
  serviceLevel?: 'safe' | 'balanced' | 'max';
  environment?: 'live' | 'test';
  products: SyncProductPayload[];
}

export interface DecidePayload {
  action: 'approve' | 'reject';
  approvedQty?: number;
  reason?: string;
  actorId?: string;
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function createDecisionEngineClient(options: DecisionEngineClientOptions) {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fetchFn = options.fetchImpl ?? fetch;

  async function request<T>(
    path: string,
    init: RequestInit & { idempotencyKey?: string } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.apiKey}`,
      'Content-Type': 'application/json',
      ...(init.idempotencyKey ? { 'X-Idempotency-Key': init.idempotencyKey } : {}),
    };
    const res = await fetchFn(`${baseUrl}${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
    });
    const text = await res.text();
    const parsed = text ? (JSON.parse(text) as unknown) : {};
    if (!res.ok) {
      const msg =
        typeof parsed === 'object' && parsed !== null && 'error' in parsed
          ? String((parsed as { error: unknown }).error)
          : `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return parsed as T;
  }

  return {
    store: {
      syncSnapshot: <T = unknown>(payload: SyncSnapshotPayload, opts?: { idempotencyKey?: string }) =>
        request<T>('/api/v1/store/sync-snapshot', {
          method: 'POST',
          body: JSON.stringify(payload),
          ...(opts?.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
        }),
    },
    decisions: {
      list: <T = unknown>() => request<T>('/api/v1/decisions', { method: 'GET' }),
      decide: <T = unknown>(decisionId: string, payload: DecidePayload, opts?: { idempotencyKey?: string }) =>
        request<T>(`/api/v1/decisions/${encodeURIComponent(decisionId)}/decide`, {
          method: 'POST',
          body: JSON.stringify(payload),
          ...(opts?.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
        }),
    },
    webhooks: {
      verifyAndParse: async <T = Record<string, unknown>>(
        rawBody: string,
        signatureHeader: string,
        secret: string,
        toleranceSeconds = 300,
      ): Promise<T> => {
        const parts = Object.fromEntries(
          signatureHeader.split(',').map((kv) => {
            const [k, v] = kv.trim().split('=');
            return [k ?? '', v ?? ''];
          }),
        );
        const ts = Number(parts['t']);
        const v1 = parts['v1'] ?? '';
        if (!Number.isFinite(ts) || !v1) {
          throw new Error('Invalid X-Engine-Signature header');
        }
        const nowSec = Math.floor(Date.now() / 1000);
        if (Math.abs(nowSec - ts) > toleranceSeconds) {
          throw new Error('Webhook signature timestamp outside tolerance window');
        }
        const expected = await hmacSha256Hex(secret, `${ts}.${rawBody}`);
        if (!timingSafeHexEqual(expected, v1)) {
          throw new Error('Invalid webhook HMAC signature');
        }
        return JSON.parse(rawBody) as T;
      },
    },
  };
}
