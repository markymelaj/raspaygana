-- Use the schema owner. Login credentials and group memberships are provisioned separately.
BEGIN;

-- statement
DO $$ BEGIN
  IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ryg_campaign_access') THEN CREATE ROLE ryg_campaign_access NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ryg_sandbox_access') THEN CREATE ROLE ryg_sandbox_access NOLOGIN; END IF;
END $$;

-- statement
CREATE OR REPLACE FUNCTION ryg.record_draft() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'invalid revision'; END IF;
  NEW.updated_at=now();
  INSERT INTO ryg.campaign_audit(revision,config) VALUES(NEW.revision,NEW.config);
  RETURN NEW;
END $$;

-- statement
CREATE FUNCTION ryg.create_sandbox_invite(p_buyer uuid,p_hash text)
RETURNS timestamptz LANGUAGE plpgsql SET search_path='' AS $$
DECLARE expiry timestamptz;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ryg.launch_gates WHERE sandbox_enabled AND NOT payments_enabled AND NOT awards_enabled) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='sandbox closed';
  END IF;
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid invite hash';
  END IF;
  PERFORM 1 FROM ryg.accounts WHERE id=p_buyer AND role='buyer' AND email_verified_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='verified buyer required'; END IF;
  IF (SELECT count(*) FROM ryg.invites WHERE sender_id=p_buyer AND expires_at>now())>=10 THEN RETURN NULL; END IF;
  INSERT INTO ryg.invites(sender_id,token_hash,expires_at)
    VALUES(p_buyer,p_hash,now()+interval '7 days') RETURNING expires_at INTO expiry;
  RETURN expiry;
END $$;

-- statement
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ryg FROM PUBLIC;
-- statement
GRANT USAGE ON SCHEMA ryg TO ryg_campaign_access,ryg_sandbox_access;
-- statement
GRANT SELECT(id,revision,config), UPDATE(revision,config) ON ryg.campaign_drafts TO ryg_campaign_access;
-- statement
GRANT SELECT ON ryg.launch_gates,ryg.accounts,ryg.products,ryg.merchants,ryg.orders,ryg.cards,ryg.reveals,ryg.invites,ryg.referral_events,ryg.merchant_ledger TO ryg_sandbox_access;
-- statement
GRANT INSERT(auth_subject,email,email_verified_at), UPDATE(email,email_verified_at) ON ryg.accounts TO ryg_sandbox_access;
-- statement
GRANT INSERT(buyer_id,product_code,merchant_id,total_clp,idempotency_key,sandbox,commission_bps) ON ryg.orders TO ryg_sandbox_access;
-- statement
GRANT UPDATE(idempotency_key) ON ryg.orders TO ryg_sandbox_access;
-- statement
GRANT UPDATE(design_code,sender,recipient,message,secret_sender,disposition,share_token_hash,share_expires_at) ON ryg.cards TO ryg_sandbox_access;
-- statement
GRANT UPDATE(state) ON ryg.reveals TO ryg_sandbox_access;
-- statement
GRANT INSERT(sender_id,token_hash,expires_at), UPDATE(expires_at) ON ryg.invites TO ryg_sandbox_access;
-- statement
GRANT INSERT(invite_id,invited_id,verified_at,state) ON ryg.referral_events TO ryg_sandbox_access;
-- statement
GRANT INSERT(actor_id,action,entity_type,entity_id) ON ryg.audit_events TO ryg_sandbox_access;
-- statement
GRANT USAGE ON SEQUENCE ryg.audit_events_id_seq TO ryg_sandbox_access;
-- statement
GRANT EXECUTE ON FUNCTION ryg.place_sandbox_order(uuid,text,text,text),ryg.create_sandbox_invite(uuid,text),ryg.redeem_digital_invite(uuid,text) TO ryg_sandbox_access;
COMMIT;
