import { z } from 'zod';
import { StockBatchSchema } from '../engine/retail/types.js';

export const ApiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  message_ar: z.string(),
  field: z.string().optional(),
});
export type ApiErrorPayload = z.infer<typeof ApiErrorSchema>;

export const SyncProductItemSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(120),
  category: z.string().max(60).default('عام'),
  supplier: z.string().max(80).default('غير محدد'),
  price: z.number().nonnegative(),
  cost: z.number().positive(),
  stock: z.number(),
  dailyDemand: z.number().nonnegative(),
  soldUnits: z.number().nonnegative().default(0),
  inboundUnits: z.number().nonnegative().default(0),
  leadTimeDays: z.number().int().nonnegative().default(3),
  moq: z.number().int().nonnegative().default(0),
  volume: z.number().nonnegative().default(1),
  shelfLifeDays: z.number().int().positive().optional(),
  batches: z.array(StockBatchSchema).optional(),
});
export type SyncProductItem = z.infer<typeof SyncProductItemSchema>;

export const SyncSnapshotRequestSchema = z.object({
  storeName: z.string().min(1).max(120),
  currency: z.string().max(8).default('EGP'),
  cash: z.number().nonnegative(),
  horizonDays: z.number().int().min(7).max(120).default(30),
  warehouseCapacity: z.number().positive(),
  holdingRatePerMonth: z.number().min(0).max(1).default(0.03),
  serviceLevel: z.enum(['safe', 'balanced', 'max']).default('balanced'),
  environment: z.enum(['live', 'test']).optional(),
  products: z.array(SyncProductItemSchema).min(1).max(300),
});
export type SyncSnapshotRequest = z.input<typeof SyncSnapshotRequestSchema>;

export const SolverCertificateSchema = z.object({
  runId: z.string(),
  status: z.enum(['optimal', 'suboptimal']),
  audited: z.boolean(),
  netProfit: z.number(),
  spend: z.number(),
  cashLeft: z.number(),
  issuedAt: z.string(),
});
export type SolverCertificate = z.infer<typeof SolverCertificateSchema>;

export const DecideRequestSchema = z.object({
  action: z.enum(['approve', 'reject']),
  approvedQty: z.number().nonnegative().optional(),
  reason: z.string().max(500).optional(),
  actorId: z.string().max(120).optional(),
});
export type DecideRequest = z.infer<typeof DecideRequestSchema>;

export const WebhookEventEnum = z.enum(['decision.approved', 'stockout.urgent', 'expiry.alert', 'webhook.ping']);
export type WebhookEventType = z.infer<typeof WebhookEventEnum>;

export const RegisterWebhookRequestSchema = z.object({
  url: z.string().url(),
  events: z.array(WebhookEventEnum).min(1),
  secret: z.string().min(16).max(256).optional(),
});
export type RegisterWebhookRequest = z.infer<typeof RegisterWebhookRequestSchema>;

export const WebhookTestPingRequestSchema = z.object({
  endpointId: z.string().optional(),
  url: z.string().url().optional(),
});
export type WebhookTestPingRequest = z.infer<typeof WebhookTestPingRequestSchema>;

export const SupplierBlockConstraintSchema = z.object({
  type: z.literal('supplier_block'),
  supplierName: z.string().min(1).max(80),
  expiresAt: z.string(),
  reason: z.string().max(200).default(''),
});

export const CashCapConstraintSchema = z.object({
  type: z.literal('cash_cap'),
  maxCash: z.number().nonnegative(),
  expiresAt: z.string(),
  reason: z.string().max(200).default(''),
});

export const ServiceLevelConstraintSchema = z.object({
  type: z.literal('service_level'),
  level: z.enum(['safe', 'balanced', 'max']),
  expiresAt: z.string(),
  reason: z.string().max(200).default(''),
});

export const StructuredConstraintSchema = z.discriminatedUnion('type', [
  SupplierBlockConstraintSchema,
  CashCapConstraintSchema,
  ServiceLevelConstraintSchema,
]);
export type StructuredConstraint = z.infer<typeof StructuredConstraintSchema>;

export const ProposedConstraintSchema = z.object({
  status: z.literal('pending_confirmation'),
  constraint: StructuredConstraintSchema,
  sourceText: z.string(),
});
export type ProposedConstraint = z.infer<typeof ProposedConstraintSchema>;
