import { createHmac } from 'node:crypto';
import type { DecisionEngineRepository } from './repository.js';

export class SsrfValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfValidationError';
  }
}

function isPrivateIpv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return true;

  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 0) return true; // 0.0.0.0/8
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === '::1' || clean === '::') return true;
  if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // fc00::/7 unique local
  if (clean.startsWith('fe80:')) return true; // link-local
  if (clean.startsWith('::ffff:')) {
    const v4 = clean.slice('::ffff:'.length);
    return isPrivateIpv4(v4);
  }
  return false;
}

/**
 * Strict SSRF guard: requires HTTPS and rejects localhost, internal domains, and private IP ranges.
 */
export function validateWebhookUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfValidationError('Invalid webhook URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new SsrfValidationError('Webhook URL must use https://');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isPrivateIpv4(host) ||
    isPrivateIpv6(host)
  ) {
    throw new SsrfValidationError(`Blocked internal or private webhook host: ${host}`);
  }

  return parsed;
}

export function signWebhookPayload(rawBody: string, secret: string, timestampSec = Math.floor(Date.now() / 1000)): string {
  const digest = createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`, 'utf8').digest('hex');
  return `t=${timestampSec},v1=${digest}`;
}

export async function deliverWebhookWithRetry(input: {
  repo: DecisionEngineRepository;
  tenantId: string;
  endpointId: string;
  url: string;
  secret: string;
  eventType: string;
  payload: Record<string, unknown>;
  fetchFn?: typeof fetch;
  maxAttempts?: number;
  baseDelayMs?: number;
}): Promise<{ success: boolean; statusCode: number | null; attempts: number; error?: string }> {
  validateWebhookUrl(input.url);

  const fetchImpl = input.fetchFn ?? fetch;
  const maxAttempts = input.maxAttempts ?? 3;
  const baseDelayMs = input.baseDelayMs ?? 150;
  const rawBody = JSON.stringify(input.payload);

  let lastStatus: number | null = null;
  let lastError: string | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const sig = signWebhookPayload(rawBody, input.secret);
    try {
      const res = await fetchImpl(input.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Engine-Signature': sig,
          'X-Engine-Event': input.eventType,
        },
        body: rawBody,
      });
      lastStatus = res.status;
      if (res.ok) {
        if (input.repo.logIntegrationEvent) {
          await input.repo.logIntegrationEvent({
            tenant_id: input.tenantId,
            endpoint_id: input.endpointId,
            event_type: input.eventType,
            status_code: res.status,
            attempts: attempt,
            success: true,
            error_message: null,
            payload_json: input.payload,
          });
        }
        return { success: true, statusCode: res.status, attempts: attempt };
      }
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error';
    }

    if (attempt < maxAttempts && baseDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** (attempt - 1)));
    }
  }

  if (input.repo.logIntegrationEvent) {
    await input.repo.logIntegrationEvent({
      tenant_id: input.tenantId,
      endpoint_id: input.endpointId,
      event_type: input.eventType,
      status_code: lastStatus,
      attempts: maxAttempts,
      success: false,
      error_message: lastError ?? 'Delivery failed',
      payload_json: input.payload,
    });
  }

  return {
    success: false,
    statusCode: lastStatus,
    attempts: maxAttempts,
    ...(lastError !== undefined ? { error: lastError } : {}),
  };
}
