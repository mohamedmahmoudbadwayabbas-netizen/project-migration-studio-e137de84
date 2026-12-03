import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { SyncSnapshotRequest } from '../../shared/api-contracts.js';

export type PlatformId = 'shopify' | 'salla' | 'zid' | 'woocommerce';

export class WebhookSignatureError extends Error {
  readonly statusCode = 401;
  constructor(message = 'Invalid webhook HMAC signature') {
    super(message);
    this.name = 'WebhookSignatureError';
  }
}

export interface PlatformConnectionRecord {
  id: string;
  tenant_id: string;
  platform: PlatformId;
  shop_domain: string;
  encrypted_access_token: string;
  token_iv: string;
  scope: string | null;
  webhook_secret: string;
  status: 'connected' | 'disconnected' | 'syncing';
  synced_products_count: number;
  last_webhook_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface NormalizedWebhookEvent {
  eventId: string;
  platform: PlatformId;
  eventType: 'inventory.updated' | 'order.created' | 'order.cancelled' | 'product.updated';
  skuId: string;
  deltaQty: number;
  absoluteStock?: number | undefined;
  occurredAt: string;
  raw: Record<string, unknown>;
}

export interface StorePlatformAdapter {
  readonly platform: PlatformId;
  buildOAuthUrl(tenantId: string, redirectUri: string, state: string, shopDomain?: string): string;
  exchangeCodeForToken(input: {
    code: string;
    shopDomain: string;
    redirectUri: string;
    fetchFn?: typeof fetch;
  }): Promise<{ accessToken: string; scope?: string; shopDomain: string }>;
  fetchHistoricalSnapshot(
    connection: {
      shopDomain: string;
      accessToken: string;
      storeName?: string;
      cash?: number;
      warehouseCapacity?: number;
    },
    days?: number,
    fetchFn?: typeof fetch,
  ): Promise<SyncSnapshotRequest>;
  verifyAndNormalizeWebhook(
    headers: Record<string, string | undefined>,
    rawBody: string,
    secret: string,
  ): NormalizedWebhookEvent;
}

function deriveAesKey(masterSecret: string): Buffer {
  return createHash('sha256').update(masterSecret, 'utf8').digest();
}

export function encryptAccessToken(plainToken: string, masterSecret: string): { ciphertext: string; iv: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveAesKey(masterSecret), iv);
  const enc = Buffer.concat([cipher.update(plainToken, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: Buffer.concat([enc, tag]).toString('base64'),
    iv: iv.toString('base64'),
  };
}

export function decryptAccessToken(ciphertextB64: string, ivB64: string, masterSecret: string): string {
  const raw = Buffer.from(ciphertextB64, 'base64');
  const iv = Buffer.from(ivB64, 'base64');
  const tag = raw.subarray(raw.length - 16);
  const enc = raw.subarray(0, raw.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', deriveAesKey(masterSecret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

export function readHeaderIgnoreCase(
  headers: Record<string, string | undefined>,
  name: string,
): string | undefined {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}
