BEGIN;

-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
ALTER FUNCTION ryg.public_instant_status() RENAME TO instant_activation_internal;

-- statement
REVOKE EXECUTE ON FUNCTION ryg.instant_activation_internal() FROM PUBLIC, ryg_checkout_access;

-- statement
CREATE FUNCTION ryg.public_instant_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE
    WHEN details IS NULL THEN NULL
    WHEN (details->>'remaining')::bigint > 0 THEN jsonb_build_object('state','pending')
    ELSE jsonb_build_object('state','available','amount',details->'amount')
  END
  FROM (SELECT ryg.instant_activation_internal() AS details) snapshot
$$;

-- statement
REVOKE EXECUTE ON FUNCTION ryg.public_instant_status() FROM PUBLIC;

-- statement
GRANT EXECUTE ON FUNCTION ryg.public_instant_status() TO ryg_checkout_access;

COMMIT;
