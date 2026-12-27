-- Sync updated RLS helper function and policies from src/lib/db/rls.sql.
-- Safe and idempotent across partial or full schemas.

CREATE OR REPLACE FUNCTION current_tenant_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_tenant_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION current_user_id() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION current_user_role() RETURNS text AS $$
  SELECT NULLIF(current_setting('app.current_user_role', true), '');
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION current_clerk_id() RETURNS text AS $$
  SELECT NULLIF(current_setting('app.current_clerk_id', true), '');
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION current_membership_active() RETURNS boolean AS $$
  SELECT EXISTS (
    SELECT 1
    FROM users
    WHERE users.id = current_user_id()
      AND users.tenant_id = current_tenant_id()
      AND COALESCE(users.is_active, true)
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_inbox_items', 'tenant_invites'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', t);
      EXECUTE format('DROP POLICY IF EXISTS %I_tenant_scope ON %I;', t, t);
      EXECUTE format(
        'CREATE POLICY %I_tenant_scope ON %I FOR ALL USING (tenant_id = current_tenant_id() AND current_membership_active()) WITH CHECK (tenant_id = current_tenant_id() AND current_membership_active());',
        t, t
      );
    END IF;
  END LOOP;

  IF to_regclass('public.users') IS NOT NULL THEN
    ALTER TABLE users ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS users_tenant_scope ON users;
    DROP POLICY IF EXISTS users_tenant_select ON users;
    CREATE POLICY users_tenant_select ON users
      FOR SELECT
      USING (
        (clerk_id = current_clerk_id() AND current_clerk_id() IS NOT NULL)
        OR (tenant_id = current_tenant_id() AND current_membership_active())
      );

    DROP POLICY IF EXISTS users_tenant_insert ON users;
    CREATE POLICY users_tenant_insert ON users
      FOR INSERT
      WITH CHECK (
        (
          clerk_id = current_clerk_id()
          AND current_clerk_id() IS NOT NULL
          AND current_tenant_id() IS NULL
          AND NOT EXISTS (SELECT 1 FROM users u WHERE u.clerk_id = current_clerk_id())
        )
        OR (
          tenant_id = current_tenant_id()
          AND current_membership_active()
          AND current_user_role() = 'owner'
        )
      );

    DROP POLICY IF EXISTS users_tenant_update ON users;
    CREATE POLICY users_tenant_update ON users
      FOR UPDATE
      USING (
        tenant_id = current_tenant_id()
        AND current_membership_active()
        AND (id = current_user_id() OR current_user_role() = 'owner')
      )
      WITH CHECK (
        tenant_id = current_tenant_id()
        AND current_membership_active()
        AND (id = current_user_id() OR current_user_role() = 'owner')
      );

    DROP POLICY IF EXISTS users_tenant_delete ON users;
    CREATE POLICY users_tenant_delete ON users
      FOR DELETE
      USING (
        tenant_id = current_tenant_id()
        AND current_membership_active()
        AND current_user_role() = 'owner'
      );
  END IF;

  IF to_regclass('public.memories') IS NOT NULL THEN
    ALTER TABLE memories ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS memories_tenant_scope ON memories;
    CREATE POLICY memories_tenant_scope ON memories
      FOR ALL
      USING (client_id = current_tenant_id() AND current_membership_active())
      WITH CHECK (client_id = current_tenant_id() AND current_membership_active());
  END IF;

  IF to_regclass('public.e_invoice_status') IS NOT NULL AND to_regclass('public.invoices') IS NOT NULL THEN
    ALTER TABLE e_invoice_status ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS e_invoice_status_tenant_scope ON e_invoice_status;
    CREATE POLICY e_invoice_status_tenant_scope ON e_invoice_status
      FOR ALL
      USING (current_membership_active() AND EXISTS (SELECT 1 FROM invoices i WHERE i.id = e_invoice_status.invoice_id AND i.tenant_id = current_tenant_id()))
      WITH CHECK (current_membership_active() AND EXISTS (SELECT 1 FROM invoices i WHERE i.id = e_invoice_status.invoice_id AND i.tenant_id = current_tenant_id()));
  END IF;

  IF to_regclass('public.document_extractions') IS NOT NULL AND to_regclass('public.documents') IS NOT NULL THEN
    ALTER TABLE document_extractions ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS document_extractions_tenant_scope ON document_extractions;
    CREATE POLICY document_extractions_tenant_scope ON document_extractions
      FOR ALL
      USING (current_membership_active() AND EXISTS (SELECT 1 FROM documents d WHERE d.id = document_extractions.document_id AND d.tenant_id = current_tenant_id()))
      WITH CHECK (current_membership_active() AND EXISTS (SELECT 1 FROM documents d WHERE d.id = document_extractions.document_id AND d.tenant_id = current_tenant_id()));
  END IF;
END $$;
