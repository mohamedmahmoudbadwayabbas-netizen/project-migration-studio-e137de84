import { z } from 'zod';
import type { LLMProvider } from '../ai-bridge.js';

export const StandardFieldEnum = z.enum([
  'id',
  'name',
  'category',
  'supplier',
  'price',
  'cost',
  'stock',
  'dailyDemand',
  'soldUnits',
  'leadTimeDays',
  'moq',
  'shelfLifeDays',
  'inboundUnits',
]);
export type StandardField = z.infer<typeof StandardFieldEnum>;

export const FieldMappingEntrySchema = z.object({
  targetField: StandardFieldEnum,
  sourceColumn: z.string().min(1),
  unitMultiplier: z.number().positive().default(1),
  normalizedUnit: z.enum(['piece', 'kg', 'g', 'liter', 'ml', 'carton', 'day', 'currency']).default('piece'),
  confidence: z.number().min(0).max(1),
});
export type FieldMappingEntry = z.infer<typeof FieldMappingEntrySchema>;

export const SchemaMappingRawResponseSchema = z.object({
  mappings: z.array(FieldMappingEntrySchema).min(1),
  unmappedColumns: z.array(z.string()).default([]),
  notes: z.string().default(''),
});

export type FindingSeverity = 'critical' | 'warning';
export type FindingCode = 'NEGATIVE_STOCK' | 'PRICE_BELOW_COST' | 'SALES_EXCEED_STOCK';

export interface InventoryFinding {
  code: FindingCode;
  severity: FindingSeverity;
  rowIndex: number;
  skuId: string;
  skuName: string;
  message: string;
}

export interface MappedInventoryRow {
  id: string;
  name: string;
  category: string;
  supplier: string;
  price: number;
  cost: number;
  stock: number;
  soldUnits: number;
  inboundUnits: number;
  dailyDemand?: number | undefined;
  leadTimeDays?: number | undefined;
  moq?: number | undefined;
  shelfLifeDays?: number | undefined;
}

export interface SchemaMappingProposal {
  status: 'pending_confirmation';
  mappings: FieldMappingEntry[];
  unmappedColumns: string[];
  findings: InventoryFinding[];
  notes: string;
}

export interface ConfirmedStoreMapping {
  status: 'confirmed';
  tenantId: string;
  mappings: FieldMappingEntry[];
  confirmedAt: string;
}

/**
 * Deterministic contradiction detector over mapped POS / Excel / CSV rows.
 */
export function detectInventoryFindings(rows: MappedInventoryRow[]): InventoryFinding[] {
  const findings: InventoryFinding[] = [];
  rows.forEach((row, idx) => {
    if (row.stock < 0) {
      findings.push({
        code: 'NEGATIVE_STOCK',
        severity: 'critical',
        rowIndex: idx,
        skuId: row.id,
        skuName: row.name,
        message: `مخزون سالب (${row.stock}) للصنف «${row.name}» — يتطلب جردًا أو تصحيحًا فوريًا.`,
      });
    }
    if (row.cost > 0 && row.price < row.cost) {
      findings.push({
        code: 'PRICE_BELOW_COST',
        severity: 'critical',
        rowIndex: idx,
        skuId: row.id,
        skuName: row.name,
        message: `سعر البيع (${row.price}) أقل من التكلفة (${row.cost}) للصنف «${row.name}».`,
      });
    }
    if (row.soldUnits > Math.max(0, row.stock) && row.inboundUnits <= 0) {
      findings.push({
        code: 'SALES_EXCEED_STOCK',
        severity: 'warning',
        rowIndex: idx,
        skuId: row.id,
        skuName: row.name,
        message: `المبيعات المسجلة (${row.soldUnits}) تتجاوز المخزون المتاح (${row.stock}) دون حركات توريد للصنف «${row.name}».`,
      });
    }
  });
  return findings;
}

/**
 * Applies a mapping deterministically (without calling the LLM) to raw spreadsheet/CSV rows.
 */
export function applyColumnMapping(
  mappings: FieldMappingEntry[],
  rawRows: Array<Record<string, unknown>>,
): MappedInventoryRow[] {
  const byTarget = new Map<StandardField, FieldMappingEntry>();
  for (const m of mappings) {
    byTarget.set(m.targetField, m);
  }

  const readStr = (row: Record<string, unknown>, field: StandardField, fallback: string): string => {
    const entry = byTarget.get(field);
    if (!entry) return fallback;
    const raw = row[entry.sourceColumn];
    if (raw === undefined || raw === null) return fallback;
    const s = String(raw).trim();
    return s.length > 0 ? s : fallback;
  };

  const readNum = (row: Record<string, unknown>, field: StandardField, fallback: number): number => {
    const entry = byTarget.get(field);
    if (!entry) return fallback;
    const raw = row[entry.sourceColumn];
    if (raw === undefined || raw === null || raw === '') return fallback;
    const parsed = Number(String(raw).replace(/,/g, '').trim());
    if (!Number.isFinite(parsed)) return fallback;
    return parsed * entry.unitMultiplier;
  };

  const readOptNum = (row: Record<string, unknown>, field: StandardField): number | undefined => {
    const entry = byTarget.get(field);
    if (!entry) return undefined;
    const raw = row[entry.sourceColumn];
    if (raw === undefined || raw === null || raw === '') return undefined;
    const parsed = Number(String(raw).replace(/,/g, '').trim());
    if (!Number.isFinite(parsed)) return undefined;
    return parsed * entry.unitMultiplier;
  };

  return rawRows.map((row, idx) => ({
    id: readStr(row, 'id', `ROW-${idx + 1}`),
    name: readStr(row, 'name', `صنف ${idx + 1}`),
    category: readStr(row, 'category', 'عام'),
    supplier: readStr(row, 'supplier', 'غير محدد'),
    price: readNum(row, 'price', 0),
    cost: readNum(row, 'cost', 0),
    stock: readNum(row, 'stock', 0),
    soldUnits: readNum(row, 'soldUnits', 0),
    inboundUnits: readNum(row, 'inboundUnits', 0),
    dailyDemand: readOptNum(row, 'dailyDemand'),
    leadTimeDays: readOptNum(row, 'leadTimeDays'),
    moq: readOptNum(row, 'moq'),
    shelfLifeDays: readOptNum(row, 'shelfLifeDays'),
  }));
}

/**
 * AI Schema Mapper: LLM proposes column mappings + unit conversions at temperature=0.
 * Never mutates store data automatically; returns a pending_confirmation proposal.
 */
export async function proposeColumnMapping(
  llm: LLMProvider,
  columns: string[],
  sampleRows: Array<Record<string, unknown>>,
): Promise<SchemaMappingProposal> {
  const system = [
    'You are a strict data schema mapper for retail POS/Excel/CSV imports (Arabic, Egyptian dialect, or English headers).',
    'Map the provided source columns to standard fields: id, name, category, supplier, price, cost, stock, dailyDemand, soldUnits, leadTimeDays, moq, shelfLifeDays, inboundUnits.',
    'If a column uses grams (g/جم) or cartons (كرتونة), set unitMultiplier accordingly to normalize to kg or piece.',
    'Return ONLY valid JSON: {"mappings":[{"targetField":...,"sourceColumn":...,"unitMultiplier":number,"normalizedUnit":...,"confidence":number}],"unmappedColumns":[...],"notes":string}.',
    'Do NOT invent columns that do not exist in the input columns list.',
  ].join('\n');

  const user = JSON.stringify({
    columns,
    sampleRows: sampleRows.slice(0, 5),
  });

  const raw = await llm.completeJson(system, user, { temperature: 0 });
  const parsed = SchemaMappingRawResponseSchema.parse(raw);
  const validCols = new Set(columns);
  const sanitizedMappings = parsed.mappings.filter((m) => validCols.has(m.sourceColumn));

  const mappedSample = applyColumnMapping(sanitizedMappings, sampleRows);
  const findings = detectInventoryFindings(mappedSample);

  return {
    status: 'pending_confirmation',
    mappings: sanitizedMappings,
    unmappedColumns: parsed.unmappedColumns,
    findings,
    notes: parsed.notes,
  };
}

export function confirmColumnMapping(tenantId: string, proposal: SchemaMappingProposal): ConfirmedStoreMapping {
  return {
    status: 'confirmed',
    tenantId,
    mappings: proposal.mappings,
    confirmedAt: new Date().toISOString(),
  };
}
