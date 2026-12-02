-- Apply in Neon QA. The access group cannot log in by itself.
BEGIN;
-- statement
DO $$ BEGIN
  IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ryg_checkout_access') THEN CREATE ROLE ryg_checkout_access NOLOGIN; END IF;
END $$;
-- statement
GRANT USAGE ON SCHEMA ryg TO ryg_checkout_access;
-- statement
GRANT SELECT (id,sandbox_enabled,payments_enabled,awards_enabled) ON ryg.launch_gates TO ryg_checkout_access;
-- statement
GRANT SELECT (code,price_clp,title) ON ryg.products TO ryg_checkout_access;
-- statement
GRANT SELECT (id,key_hash,intent_hash,product_code,total_clp,email,phone,state,preference_started_at,preference_id,preference_url,expires_at,issued_scratches),
  INSERT (key_hash,intent_hash,product_code,total_clp,email,phone,card),
  UPDATE (key_hash,preference_started_at,preference_id,preference_url) ON ryg.checkout_sessions TO ryg_checkout_access;
-- statement
GRANT EXECUTE ON FUNCTION ryg.settle_sandbox_checkout(uuid,text,integer,text,integer,timestamptz) TO ryg_checkout_access;
COMMIT;
