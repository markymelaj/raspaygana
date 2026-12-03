BEGIN;

-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
CREATE TABLE ryg.operator_access (
  id integer PRIMARY KEY CHECK (id=1),
  password_hash text CHECK (password_hash ~ '^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$'),
  setup_hash text CHECK (setup_hash ~ '^[0-9a-f]{64}$'),
  setup_expires_at timestamptz,
  rotated_at timestamptz,
  CHECK ((setup_hash IS NULL) = (setup_expires_at IS NULL))
);

-- statement
CREATE FUNCTION ryg.operator_password_hash() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT password_hash FROM ryg.operator_access WHERE id=1
$$;

-- statement
CREATE FUNCTION ryg.operator_setup_pending(p_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM ryg.operator_access WHERE id=1 AND setup_hash=p_hash AND setup_expires_at>now())
$$;

-- statement
CREATE FUNCTION ryg.finish_operator_setup(p_hash text,p_password_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_password_hash IS NULL OR p_password_hash !~ '^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$' THEN RETURN false; END IF;
  UPDATE ryg.operator_access SET password_hash=p_password_hash,setup_hash=NULL,setup_expires_at=NULL,rotated_at=now()
    WHERE id=1 AND setup_hash=p_hash AND setup_expires_at>now();
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO ryg.audit_events(action,entity_type,entity_id)
    VALUES('operator_access_activated','operations','admin');
  RETURN true;
END $$;

-- statement
CREATE TABLE ryg.sales_referrers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 2 AND 60),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{0,35}-[0-9a-f]{12}$'),
  rate_bps integer NOT NULL DEFAULT 5000 CHECK (rate_bps BETWEEN 0 AND 10000),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- statement
CREATE UNIQUE INDEX sales_referrers_display_name ON ryg.sales_referrers(lower(display_name));

-- statement
CREATE TABLE ryg.attributed_sales (
  checkout_id uuid PRIMARY KEY REFERENCES ryg.public_orders(checkout_id),
  referrer_id uuid NOT NULL REFERENCES ryg.sales_referrers(id),
  rate_bps integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  commission_clp integer NOT NULL CHECK (commission_clp>=0),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- statement
CREATE INDEX attributed_sales_referrer ON ryg.attributed_sales(referrer_id);

-- statement
CREATE FUNCTION ryg.create_sales_referrer(p_name text,p_slug text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ref ryg.sales_referrers;
BEGIN
  IF p_slug IS NULL OR p_slug !~ '^[a-z0-9][a-z0-9-]{0,35}$' OR p_name IS NULL
    OR length(btrim(p_name)) NOT BETWEEN 2 AND 60 OR p_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid referrer';
  END IF;
  INSERT INTO ryg.sales_referrers(display_name,code)
    VALUES(btrim(p_name),p_slug||'-'||left(replace(gen_random_uuid()::text,'-',''),12))
    ON CONFLICT ((lower(display_name))) DO NOTHING RETURNING * INTO ref;
  IF FOUND THEN
    INSERT INTO ryg.audit_events(action,entity_type,entity_id)
      VALUES('sales_referrer_created','referrer',ref.id::text);
  ELSE
    SELECT * INTO ref FROM ryg.sales_referrers WHERE lower(display_name)=lower(btrim(p_name));
  END IF;
  RETURN jsonb_build_object('name',ref.display_name,'code',ref.code,'rate',ref.rate_bps);
END $$;

-- statement
CREATE FUNCTION ryg.create_referred_checkout(p_key text,p_intent text,p_product text,p_email text,p_phone text,
  p_card jsonb,p_terms text,p_referral text)
RETURNS TABLE(id uuid,product_code text,total_clp integer,email text,state text,preference_url text,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE purchase record;
BEGIN
  SELECT * INTO purchase FROM ryg.create_public_checkout(p_key,p_intent,p_product,p_email,p_phone,p_card,p_terms);
  IF NOT FOUND THEN RETURN; END IF;
  IF p_referral IS NOT NULL THEN
    INSERT INTO ryg.attributed_sales(checkout_id,referrer_id,rate_bps,commission_clp)
      SELECT purchase.id,ref.id,ref.rate_bps,(purchase.total_clp::bigint*ref.rate_bps/10000)::integer
      FROM ryg.sales_referrers ref WHERE ref.code=p_referral AND ref.enabled
      ON CONFLICT(checkout_id) DO NOTHING;
  END IF;
  RETURN QUERY SELECT purchase.id,purchase.product_code,purchase.total_clp,purchase.email,purchase.state,
    purchase.preference_url,purchase.expires_at;
END $$;

-- statement
CREATE FUNCTION ryg.referrals_overview() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('links',COALESCE(
    (SELECT jsonb_agg(to_jsonb(stats) ORDER BY stats.created_at DESC) FROM (
      SELECT r.display_name AS name,r.code,r.rate_bps AS rate,r.enabled,r.created_at,
        count(a.checkout_id) AS orders,
        count(*) FILTER (WHERE cs.state='paid') AS paid,
        COALESCE(sum(cs.total_clp) FILTER (WHERE cs.state='paid'),0) AS sales,
        COALESCE(sum(a.commission_clp) FILTER (WHERE cs.state='paid'),0) AS commission,
        count(*) FILTER (WHERE cs.state IN ('refunded','review')) AS excluded
      FROM ryg.sales_referrers r LEFT JOIN ryg.attributed_sales a ON a.referrer_id=r.id
      LEFT JOIN ryg.checkout_sessions cs ON cs.id=a.checkout_id
      GROUP BY r.id
    ) stats),'[]'::jsonb),
    'orders',COALESCE((SELECT jsonb_agg(to_jsonb(recent) ORDER BY recent.created_at DESC) FROM (
      SELECT r.display_name AS name,r.code,cs.id AS order_id,cs.created_at,cs.state,cs.total_clp,
        CASE WHEN cs.state='paid' THEN a.commission_clp ELSE 0 END AS commission
      FROM ryg.attributed_sales a JOIN ryg.sales_referrers r ON r.id=a.referrer_id
      JOIN ryg.checkout_sessions cs ON cs.id=a.checkout_id
      ORDER BY cs.created_at DESC LIMIT 100
    ) recent),'[]'::jsonb))
$$;

-- statement
REVOKE ALL ON ryg.operator_access,ryg.sales_referrers,ryg.attributed_sales FROM PUBLIC;

-- statement
REVOKE EXECUTE ON FUNCTION ryg.operator_password_hash(),ryg.operator_setup_pending(text),ryg.finish_operator_setup(text,text),
  ryg.create_sales_referrer(text,text),ryg.create_referred_checkout(text,text,text,text,text,jsonb,text,text),
  ryg.referrals_overview() FROM PUBLIC;

-- statement
GRANT EXECUTE ON FUNCTION ryg.operator_password_hash(),ryg.operator_setup_pending(text),ryg.finish_operator_setup(text,text),
  ryg.create_sales_referrer(text,text),ryg.create_referred_checkout(text,text,text,text,text,jsonb,text,text),
  ryg.referrals_overview() TO ryg_checkout_access;

COMMIT;
