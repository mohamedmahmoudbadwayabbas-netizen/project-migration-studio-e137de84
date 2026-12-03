-- Decision Intelligence Engine — Production PostgreSQL / Supabase DDL

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  environment TEXT NOT NULL DEFAULT 'live' CHECK (environment IN ('live', 'test')),
  webhook_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ontology_graphs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  graph_json JSONB NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, version)
);

CREATE INDEX IF NOT EXISTS idx_ontology_graphs_tenant_active
  ON ontology_graphs (tenant_id, is_active);

CREATE TABLE IF NOT EXISTS state_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  snapshot_json JSONB NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_state_snapshots_tenant_captured
  ON state_snapshots (tenant_id, captured_at DESC);

CREATE TABLE IF NOT EXISTS solver_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  graph_version INTEGER NOT NULL,
  snapshot_id UUID NOT NULL REFERENCES state_snapshots(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  objective_value DOUBLE PRECISION NOT NULL,
  solution_json JSONB NOT NULL,
  bottlenecks_json JSONB NOT NULL,
  duration_ms DOUBLE PRECISION NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_solver_runs_tenant_created
  ON solver_runs (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS decision_queue (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES solver_runs(id) ON DELETE CASCADE,
  activity_id TEXT NOT NULL,
  period INTEGER NOT NULL CHECK (period >= 0),
  recommended_quantity DOUBLE PRECISION NOT NULL,
  expected_profit_contribution DOUBLE PRECISION NOT NULL,
  explanation_text TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  webhook_payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_decision_queue_tenant_status
  ON decision_queue (tenant_id, status, created_at DESC);

-- Multi-tenant API keys (only SHA-256 hash stored; never raw keys)
CREATE TABLE IF NOT EXISTS tenant_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  environment TEXT NOT NULL CHECK (environment IN ('live', 'test')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_tenant_api_keys_hash
  ON tenant_api_keys (key_hash) WHERE revoked_at IS NULL;

-- Daily LLM usage cap per tenant
CREATE TABLE IF NOT EXISTS llm_daily_usage (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  calls_count INTEGER NOT NULL DEFAULT 0 CHECK (calls_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, usage_date)
);

-- Immutable audit trail for atomic decision approvals/rejections
CREATE TABLE IF NOT EXISTS decision_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id TEXT NOT NULL REFERENCES decision_queue(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('approve', 'reject')),
  reason TEXT,
  actor_type TEXT NOT NULL DEFAULT 'api',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Atomic RPC: Approve or reject a pending decision and log audit entry in one transaction
CREATE OR REPLACE FUNCTION approve_decision_atomic(
  p_tenant_id TEXT,
  p_decision_id TEXT,
  p_action TEXT,
  p_reason TEXT DEFAULT NULL,
  p_actor_type TEXT DEFAULT 'api'
) RETURNS decision_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row decision_queue;
  v_next_status TEXT;
  v_event TEXT;
  v_payload JSONB;
BEGIN
  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid decision action: %', p_action;
  END IF;

  SELECT * INTO v_row
  FROM decision_queue
  WHERE id = p_decision_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Decision "%" not found for tenant "%"', p_decision_id, p_tenant_id;
  END IF;

  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'Decision "%" is already "%" and cannot be modified', p_decision_id, v_row.status;
  END IF;

  v_next_status := CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END;
  v_event := CASE WHEN p_action = 'approve' THEN 'decision.approved' ELSE 'decision.rejected' END;
  v_payload := jsonb_set(v_row.webhook_payload, '{event}', to_jsonb(v_event));
  IF p_action = 'reject' AND p_reason IS NOT NULL THEN
    v_payload := jsonb_set(v_payload, '{reason}', to_jsonb(p_reason));
  END IF;

  UPDATE decision_queue
  SET status = v_next_status,
      decided_at = NOW(),
      webhook_payload = v_payload
  WHERE id = p_decision_id AND tenant_id = p_tenant_id
  RETURNING * INTO v_row;

  INSERT INTO decision_audit_log (decision_id, tenant_id, action, reason, actor_type)
  VALUES (p_decision_id, p_tenant_id, p_action, p_reason, p_actor_type);

  RETURN v_row;
END;
$$;

-- Atomic RPC: Save a new ontology graph version and deactivate prior active versions
CREATE OR REPLACE FUNCTION save_graph_version_atomic(
  p_tenant_id TEXT,
  p_graph_json JSONB
) RETURNS ontology_graphs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next_version INTEGER;
  v_row ontology_graphs;
BEGIN
  PERFORM 1 FROM tenants WHERE id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant "%" not found', p_tenant_id;
  END IF;

  SELECT COALESCE(MAX(version), 0) + 1 INTO v_next_version
  FROM ontology_graphs
  WHERE tenant_id = p_tenant_id;

  UPDATE ontology_graphs
  SET is_active = FALSE
  WHERE tenant_id = p_tenant_id AND is_active = TRUE;

  INSERT INTO ontology_graphs (tenant_id, version, graph_json, is_active)
  VALUES (p_tenant_id, v_next_version, p_graph_json, TRUE)
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- Atomic RPC: Check and increment daily LLM usage cap
CREATE OR REPLACE FUNCTION increment_llm_usage_atomic(
  p_tenant_id TEXT,
  p_daily_limit INTEGER
) RETURNS TABLE (allowed BOOLEAN, calls_count INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  INSERT INTO llm_daily_usage (tenant_id, usage_date, calls_count)
  VALUES (p_tenant_id, CURRENT_DATE, 0)
  ON CONFLICT (tenant_id, usage_date) DO NOTHING;

  SELECT u.calls_count INTO v_count
  FROM llm_daily_usage u
  WHERE u.tenant_id = p_tenant_id AND u.usage_date = CURRENT_DATE
  FOR UPDATE;

  IF v_count >= p_daily_limit THEN
    RETURN QUERY SELECT FALSE, v_count;
    RETURN;
  END IF;

  UPDATE llm_daily_usage
  SET calls_count = llm_daily_usage.calls_count + 1,
      updated_at = NOW()
  WHERE tenant_id = p_tenant_id AND usage_date = CURRENT_DATE
  RETURNING llm_daily_usage.calls_count INTO v_count;

  RETURN QUERY SELECT TRUE, v_count;
END;
$$;

-- Strict Row-Level Security: deny direct anon & authenticated access; allow service_role only
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE ontology_graphs ENABLE ROW LEVEL SECURITY;
ALTER TABLE state_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE solver_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE decision_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE llm_daily_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE decision_audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON tenants, ontology_graphs, state_snapshots, solver_runs, decision_queue, tenant_api_keys, llm_daily_usage, decision_audit_log FROM anon, authenticated;
GRANT ALL ON tenants, ontology_graphs, state_snapshots, solver_runs, decision_queue, tenant_api_keys, llm_daily_usage, decision_audit_log TO service_role;

DROP POLICY IF EXISTS service_role_all_tenants ON tenants;
CREATE POLICY service_role_all_tenants ON tenants FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_ontology_graphs ON ontology_graphs;
CREATE POLICY service_role_all_ontology_graphs ON ontology_graphs FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_state_snapshots ON state_snapshots;
CREATE POLICY service_role_all_state_snapshots ON state_snapshots FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_solver_runs ON solver_runs;
CREATE POLICY service_role_all_solver_runs ON solver_runs FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_decision_queue ON decision_queue;
CREATE POLICY service_role_all_decision_queue ON decision_queue FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_tenant_api_keys ON tenant_api_keys;
CREATE POLICY service_role_all_tenant_api_keys ON tenant_api_keys FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_llm_daily_usage ON llm_daily_usage;
CREATE POLICY service_role_all_llm_daily_usage ON llm_daily_usage FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_decision_audit_log ON decision_audit_log;
CREATE POLICY service_role_all_decision_audit_log ON decision_audit_log FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Phase 2: Product Supply Parameters with full source provenance
CREATE TABLE IF NOT EXISTS product_supply_params (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  cost_price DOUBLE PRECISION CHECK (cost_price > 0),
  supplier_name TEXT,
  lead_time_days INTEGER CHECK (lead_time_days >= 0),
  moq INTEGER CHECK (moq >= 0),
  shelf_life_days INTEGER CHECK (shelf_life_days > 0),
  source TEXT NOT NULL CHECK (source IN ('measured', 'merchant_input', 'assumed')),
  confidence DOUBLE PRECISION NOT NULL DEFAULT 1.0 CHECK (confidence >= 0 AND confidence <= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_product_supply_params_tenant
  ON product_supply_params (tenant_id, product_id);

-- Phase 2: Confirmed AI Schema Mapper rules per tenant
CREATE TABLE IF NOT EXISTS store_column_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  mapping_name TEXT NOT NULL DEFAULT 'default',
  mappings_json JSONB NOT NULL,
  confirmed_by TEXT,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, mapping_name)
);

-- Standalone Engine Sales & Inventory Movements tables (zero dependency on external store schemas)
CREATE TABLE IF NOT EXISTS retail_sales_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_ref TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity DOUBLE PRECISION NOT NULL CHECK (quantity >= 0),
  order_status TEXT NOT NULL DEFAULT 'completed',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_retail_sales_events_tenant_time
  ON retail_sales_events (tenant_id, product_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS retail_inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  delta_qty DOUBLE PRECISION NOT NULL,
  balance_after DOUBLE PRECISION NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_retail_inv_movements_tenant_time
  ON retail_inventory_movements (tenant_id, product_id, occurred_at DESC);

ALTER TABLE retail_sales_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE retail_inventory_movements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON retail_sales_events, retail_inventory_movements FROM anon, authenticated;
GRANT ALL ON retail_sales_events, retail_inventory_movements TO service_role;

DROP POLICY IF EXISTS service_role_all_retail_sales_events ON retail_sales_events;
CREATE POLICY service_role_all_retail_sales_events ON retail_sales_events FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_retail_inventory_movements ON retail_inventory_movements;
CREATE POLICY service_role_all_retail_inventory_movements ON retail_inventory_movements FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Standalone SQL RPC for sales & stockout-censored demand aggregation (excludes cancelled/test orders)
CREATE OR REPLACE FUNCTION aggregate_retail_sales_window(
  p_tenant_id TEXT DEFAULT 'default-store',
  p_window_days INTEGER DEFAULT 28
) RETURNS TABLE (
  product_id TEXT,
  sold_units DOUBLE PRECISION,
  orders_count BIGINT,
  stockout_days INTEGER,
  window_days INTEGER
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH win AS (
    SELECT GREATEST(1, COALESCE(p_window_days, 28)) AS days
  ),
  sales AS (
    SELECT se.product_id,
           COALESCE(SUM(se.quantity), 0)::DOUBLE PRECISION AS sold_units,
           COUNT(DISTINCT se.order_ref)::BIGINT AS orders_count
    FROM retail_sales_events se, win w
    WHERE se.tenant_id = p_tenant_id
      AND se.occurred_at >= NOW() - (w.days || ' days')::INTERVAL
      AND COALESCE(LOWER(se.order_status), 'completed') NOT IN ('cancelled', 'canceled', 'refunded', 'test', 'draft')
    GROUP BY se.product_id
  ),
  stockouts AS (
    SELECT im.product_id,
           COUNT(DISTINCT DATE(im.occurred_at))::INTEGER AS stockout_days
    FROM retail_inventory_movements im, win w
    WHERE im.tenant_id = p_tenant_id
      AND im.occurred_at >= NOW() - (w.days || ' days')::INTERVAL
      AND COALESCE(im.balance_after, 1) <= 0
    GROUP BY im.product_id
  )
  SELECT COALESCE(s.product_id, st.product_id) AS product_id,
         COALESCE(s.sold_units, 0)::DOUBLE PRECISION AS sold_units,
         COALESCE(s.orders_count, 0)::BIGINT AS orders_count,
         COALESCE(st.stockout_days, 0)::INTEGER AS stockout_days,
         w.days AS window_days
  FROM sales s
  FULL OUTER JOIN stockouts st ON st.product_id = s.product_id
  CROSS JOIN win w;
$$;

ALTER TABLE product_supply_params ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_column_mappings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON product_supply_params, store_column_mappings FROM anon, authenticated;
GRANT ALL ON product_supply_params, store_column_mappings TO service_role;

DROP POLICY IF EXISTS service_role_all_product_supply_params ON product_supply_params;
CREATE POLICY service_role_all_product_supply_params ON product_supply_params FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_store_column_mappings ON store_column_mappings;
CREATE POLICY service_role_all_store_column_mappings ON store_column_mappings FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Phase 5: Closed-Loop Purchase Orders, Webhooks, Integration Logs & Idempotency
ALTER TABLE decision_queue
  DROP CONSTRAINT IF EXISTS decision_queue_status_check;
ALTER TABLE decision_queue
  ADD CONSTRAINT decision_queue_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'superseded'));

CREATE TABLE IF NOT EXISTS purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  decision_id TEXT NOT NULL REFERENCES decision_queue(id) ON DELETE CASCADE,
  sku_id TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  ordered_qty DOUBLE PRECISION NOT NULL CHECK (ordered_qty >= 0),
  unit_cost DOUBLE PRECISION NOT NULL CHECK (unit_cost >= 0),
  total_cost DOUBLE PRECISION NOT NULL CHECK (total_cost >= 0),
  status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'sent', 'received', 'cancelled')),
  approved_by TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_tenant
  ON purchase_orders (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  signing_secret TEXT NOT NULL,
  events TEXT[] NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS integration_event_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  endpoint_id UUID REFERENCES webhook_endpoints(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  status_code INTEGER,
  attempts INTEGER NOT NULL DEFAULT 1,
  success BOOLEAN NOT NULL,
  error_message TEXT,
  payload_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_records (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  route TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, route, idempotency_key)
);

-- Supersede all older pending decisions when a new solver run is stored
CREATE OR REPLACE FUNCTION supersede_pending_decisions_atomic(
  p_tenant_id TEXT,
  p_active_run_id UUID
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE decision_queue
  SET status = 'superseded',
      decided_at = NOW()
  WHERE tenant_id = p_tenant_id
    AND status = 'pending'
    AND run_id <> p_active_run_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_event_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON purchase_orders, webhook_endpoints, integration_event_logs, idempotency_records FROM anon, authenticated;
GRANT ALL ON purchase_orders, webhook_endpoints, integration_event_logs, idempotency_records TO service_role;

DROP POLICY IF EXISTS service_role_all_purchase_orders ON purchase_orders;
CREATE POLICY service_role_all_purchase_orders ON purchase_orders FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_webhook_endpoints ON webhook_endpoints;
CREATE POLICY service_role_all_webhook_endpoints ON webhook_endpoints FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_integration_event_logs ON integration_event_logs;
CREATE POLICY service_role_all_integration_event_logs ON integration_event_logs FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_idempotency_records ON idempotency_records;
CREATE POLICY service_role_all_idempotency_records ON idempotency_records FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Omnichannel Platform Connections (encrypted OAuth tokens + webhook secrets)
CREATE TABLE IF NOT EXISTS tenant_platform_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('shopify', 'salla', 'zid', 'woocommerce')),
  shop_domain TEXT NOT NULL,
  encrypted_access_token TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  scope TEXT,
  webhook_secret TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'disconnected', 'syncing')),
  synced_products_count INTEGER NOT NULL DEFAULT 0,
  last_webhook_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, platform)
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  shop_domain TEXT,
  redirect_uri TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE tenant_platform_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_states ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON tenant_platform_connections, oauth_states FROM anon, authenticated;
GRANT ALL ON tenant_platform_connections, oauth_states TO service_role;

DROP POLICY IF EXISTS service_role_all_tenant_platform_connections ON tenant_platform_connections;
CREATE POLICY service_role_all_tenant_platform_connections ON tenant_platform_connections FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS service_role_all_oauth_states ON oauth_states;
CREATE POLICY service_role_all_oauth_states ON oauth_states FOR ALL TO service_role USING (true) WITH CHECK (true);
