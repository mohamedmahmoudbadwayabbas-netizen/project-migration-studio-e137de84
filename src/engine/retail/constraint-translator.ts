import {
  ProposedConstraintSchema,
  StructuredConstraintSchema,
  type ProposedConstraint,
  type StructuredConstraint,
} from '../../shared/api-contracts.js';
import type { LLMProvider } from '../ai-bridge.js';

export class UngroundedConstraintNumberError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UngroundedConstraintNumberError';
  }
}

/**
 * Extracts explicit numeric quantities mentioned in Arabic or English merchant text,
 * including common Arabic scale words ("ألف" -> x1000, "مليون" -> x1_000_000).
 */
export function extractAllowedNumbersFromText(text: string): Set<number> {
  const allowed = new Set<number>();
  const regex = /(\d+(?:[.,]\d+)?)\s*(ألف|الف|الاف|آلاف|k|مليون|m)?/gi;
  for (const m of text.matchAll(regex)) {
    if (!m[1]) continue;
    const base = Number(m[1].replace(',', '.'));
    if (!Number.isFinite(base)) continue;
    allowed.add(base);
    const unit = (m[2] ?? '').toLowerCase();
    if (unit === 'ألف' || unit === 'الف' || unit === 'الاف' || unit === 'آلاف' || unit === 'k') {
      allowed.add(base * 1000);
    } else if (unit === 'مليون' || unit === 'm') {
      allowed.add(base * 1_000_000);
    }
  }
  return allowed;
}

function assertConstraintNumbersGrounded(
  constraint: StructuredConstraint,
  sourceText: string,
  knownFactNumbers: number[] = [],
): void {
  if (constraint.type !== 'cash_cap') return;
  const allowed = extractAllowedNumbersFromText(sourceText);
  for (const n of knownFactNumbers) {
    if (Number.isFinite(n)) allowed.add(n);
  }
  const matched = Array.from(allowed).some((v) => Math.abs(v - constraint.maxCash) <= 1e-6);
  if (!matched) {
    throw new UngroundedConstraintNumberError(
      `حارس الأرقام رفض القيد: الرقم ${constraint.maxCash} غير موجود في نص التاجر أو حقائق المتجر.`,
    );
  }
}

/**
 * AI Constraint Translator: converts Arabic/English merchant rules into a Zod-validated
 * ProposedConstraint requiring explicit merchant confirmation before entering the solver.
 */
export async function translateMerchantConstraint(
  llm: LLMProvider,
  merchantText: string,
  knownSuppliers: string[],
  knownFactNumbers: number[] = [],
  now: Date = new Date(),
): Promise<ProposedConstraint> {
  const defaultExpiry = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  const system = [
    'You translate a store owner constraint sentence (Arabic or English) into a single structured JSON constraint.',
    'Never invent numbers that the merchant did not state.',
    'Allowed schemas:',
    '1) {"type":"supplier_block","supplierName":string,"expiresAt":ISO8601,"reason":string}',
    '2) {"type":"cash_cap","maxCash":number,"expiresAt":ISO8601,"reason":string}',
    '3) {"type":"service_level","level":"safe"|"balanced"|"max","expiresAt":ISO8601,"reason":string}',
    `If no duration is mentioned, use expiresAt="${defaultExpiry}".`,
    `Known suppliers: ${knownSuppliers.join(', ') || 'غير محدد'}`,
  ].join('\n');

  const raw = await llm.completeJson(system, merchantText, { temperature: 0 });
  const constraint = StructuredConstraintSchema.parse(raw);
  assertConstraintNumbersGrounded(constraint, merchantText, knownFactNumbers);

  return ProposedConstraintSchema.parse({
    status: 'pending_confirmation',
    constraint,
    sourceText: merchantText,
  });
}
