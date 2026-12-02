BEGIN;

-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
ALTER TABLE ryg.checkout_sessions ADD COLUMN receipt_key_hash text CHECK (receipt_key_hash ~ '^[0-9a-f]{64}$');

-- statement
CREATE UNIQUE INDEX triple_offer_once_per_source ON ryg.checkout_sessions ((card->>'promoSource'))
  WHERE product_code='triple' AND card ? 'promoSource';

-- statement
CREATE TABLE ryg.gift_access_aliases (
  hash text PRIMARY KEY CHECK (hash ~ '^[0-9a-f]{64}$'),
  card_id uuid NOT NULL REFERENCES ryg.cards(id)
);

-- statement
CREATE TABLE ryg.notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid UNIQUE REFERENCES ryg.checkout_sessions(id),
  campaign_id uuid,
  prize_position smallint,
  receipt_token text CHECK (receipt_token ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  ready_at timestamptz NOT NULL DEFAULT now(),
  first_attempt_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  lease uuid,
  lease_until timestamptz,
  accepted_at timestamptz,
  provider_id text,
  stopped_at timestamptz,
  last_error text,
  FOREIGN KEY(campaign_id,prize_position) REFERENCES ryg.public_prizes(campaign_id,position),
  UNIQUE(campaign_id,prize_position),
  CHECK ((checkout_id IS NOT NULL AND campaign_id IS NULL AND prize_position IS NULL) OR
    (checkout_id IS NULL AND campaign_id IS NOT NULL AND prize_position IS NOT NULL))
);

-- statement
CREATE INDEX notification_outbox_pending ON ryg.notification_outbox(ready_at,created_at)
  WHERE accepted_at IS NULL AND stopped_at IS NULL;

-- statement
CREATE FUNCTION ryg.enqueue_payment_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.state='paid' AND NEW.email IS NOT NULL AND
    EXISTS (SELECT 1 FROM ryg.public_orders WHERE checkout_id=NEW.id) THEN
    INSERT INTO ryg.notification_outbox(checkout_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
  ELSIF NEW.state IN ('review','refunded') THEN
    UPDATE ryg.notification_outbox SET stopped_at=now(),receipt_token=NULL,last_error='payment_inactive'
      WHERE checkout_id=NEW.id AND accepted_at IS NULL AND stopped_at IS NULL;
  END IF;
  RETURN NEW;
END $$;

-- statement
CREATE TRIGGER enqueue_payment_receipt AFTER UPDATE OF state ON ryg.checkout_sessions FOR EACH ROW
WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION ryg.enqueue_payment_receipt();

-- statement
CREATE FUNCTION ryg.enqueue_prize_alert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO ryg.notification_outbox(campaign_id,prize_position)
    VALUES(NEW.campaign_id,NEW.position) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;

-- statement
CREATE TRIGGER enqueue_prize_alert AFTER UPDATE OF winner_reveal ON ryg.public_prizes FOR EACH ROW
WHEN (OLD.winner_reveal IS NULL AND NEW.winner_reveal IS NOT NULL) EXECUTE FUNCTION ryg.enqueue_prize_alert();

-- statement
INSERT INTO ryg.notification_outbox(checkout_id)
  SELECT cs.id FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id
  WHERE cs.state='paid' AND cs.email IS NOT NULL ON CONFLICT DO NOTHING;

-- statement
INSERT INTO ryg.notification_outbox(campaign_id,prize_position)
  SELECT campaign_id,position FROM ryg.public_prizes WHERE winner_reveal IS NOT NULL ON CONFLICT DO NOTHING;

-- statement
CREATE FUNCTION ryg.checkout_auth_hash(p_order uuid,p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT key_hash FROM ryg.checkout_sessions WHERE id=p_order AND
    (key_hash=p_key OR (state='paid' AND receipt_key_hash=p_key))
$$;

-- statement
CREATE FUNCTION ryg.publish_authenticated_card(p_order uuid,p_key text,p_share text,p_slot smallint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE authenticated text; selected_card uuid;
BEGIN
  authenticated := ryg.checkout_auth_hash(p_order,p_key);
  IF authenticated IS NULL OR p_share IS NULL OR p_share !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
  IF ryg.publish_slotted_card(p_order,authenticated,p_share,p_slot) THEN RETURN true; END IF;
  SELECT c.id INTO selected_card FROM ryg.cards c JOIN ryg.checkout_sessions cs ON cs.id=c.order_id
    WHERE c.order_id=p_order AND c.slot=p_slot AND cs.state='paid' AND c.disposition='shared';
  IF selected_card IS NULL THEN RETURN false; END IF;
  INSERT INTO ryg.gift_access_aliases(hash,card_id) VALUES(p_share,selected_card) ON CONFLICT DO NOTHING;
  RETURN EXISTS (SELECT 1 FROM ryg.gift_access_aliases WHERE hash=p_share AND card_id=selected_card);
END $$;

-- statement
CREATE FUNCTION ryg.resolve_public_gift_hash(p_share text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT COALESCE((SELECT c.share_token_hash FROM ryg.gift_access_aliases a
    JOIN ryg.cards c ON c.id=a.card_id WHERE a.hash=p_share),p_share)
$$;

-- statement
CREATE FUNCTION ryg.claim_notifications(p_order uuid,p_kind text,p_limit integer) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job ryg.notification_outbox; payment ryg.checkout_sessions; prize ryg.public_prizes;
  secret text; codes jsonb; draw_time timestamptz;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 15 OR (p_kind IS NOT NULL AND p_kind NOT IN ('receipt','award')) THEN RETURN; END IF;
  FOR job IN
    SELECT n.* FROM ryg.notification_outbox n
    WHERE n.accepted_at IS NULL AND n.stopped_at IS NULL AND n.ready_at<=now()
      AND (n.lease_until IS NULL OR n.lease_until<now())
      AND (p_order IS NULL OR n.checkout_id=p_order)
      AND (p_kind IS NULL OR (p_kind='receipt')=(n.checkout_id IS NOT NULL))
    ORDER BY n.checkout_id IS NOT NULL,n.ready_at,n.created_at
    FOR UPDATE SKIP LOCKED LIMIT p_limit
  LOOP
    IF job.first_attempt_at<now()-interval '23 hours' THEN
      UPDATE ryg.notification_outbox SET stopped_at=now(),last_error='provider_review',receipt_token=NULL WHERE id=job.id;
      CONTINUE;
    END IF;
    IF job.checkout_id IS NOT NULL THEN
      -- Avoid waiting on a payment lock while holding the notification lock.
      SELECT cs.* INTO payment FROM ryg.checkout_sessions cs WHERE cs.id=job.checkout_id FOR UPDATE SKIP LOCKED;
      IF NOT FOUND THEN CONTINUE; END IF;
      IF payment.state<>'paid' OR payment.email IS NULL THEN
        UPDATE ryg.notification_outbox SET stopped_at=now(),last_error='payment_inactive',receipt_token=NULL WHERE id=job.id;
        CONTINUE;
      END IF;
      secret := COALESCE(job.receipt_token,replace(gen_random_uuid()::text || gen_random_uuid()::text,'-',''));
      UPDATE ryg.checkout_sessions SET receipt_key_hash=encode(sha256(convert_to(secret,'UTF8')),'hex') WHERE id=payment.id;
      SELECT COALESCE(jsonb_agg(left(e.reveal_id::text,8)||'-'||right(e.reveal_id::text,4) ORDER BY r.slot),'[]'::jsonb)
        INTO codes FROM ryg.reveals r JOIN ryg.draw_entries e ON e.reveal_id=r.id
        WHERE r.order_id=payment.id AND r.beneficiary='buyer' AND e.voided_at IS NULL;
      SELECT s.draw_at INTO draw_time FROM ryg.public_orders o JOIN ryg.public_sales s ON s.campaign_id=o.campaign_id
        WHERE o.checkout_id=payment.id;
    ELSE
      secret := NULL;
      SELECT * INTO prize FROM ryg.public_prizes WHERE campaign_id=job.campaign_id AND position=job.prize_position;
    END IF;
    UPDATE ryg.notification_outbox SET receipt_token=secret,attempts=attempts+1,
      first_attempt_at=COALESCE(first_attempt_at,now()),lease=gen_random_uuid(),lease_until=now()+interval '3 minutes'
      WHERE id=job.id RETURNING * INTO job;
    IF job.checkout_id IS NOT NULL THEN
      RETURN NEXT jsonb_build_object('id',job.id,'lease',job.lease,'kind','receipt','order',payment.id,
        'email',payment.email,'token',secret,'total',payment.total_clp,'product',payment.product_code,
        'entries',codes,'drawAt',draw_time);
    ELSE
      RETURN NEXT jsonb_build_object('id',job.id,'lease',job.lease,'kind','award','amount',prize.amount_clp,
        'mode',prize.awarded_via,'code',left(prize.winner_reveal::text,8)||'-'||right(prize.winner_reveal::text,4));
    END IF;
  END LOOP;
END $$;

-- statement
CREATE FUNCTION ryg.finish_notification(p_id uuid,p_lease uuid,p_provider_id text,p_error text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE ryg.notification_outbox SET
    accepted_at=CASE WHEN p_provider_id IS NOT NULL THEN now() END,
    provider_id=p_provider_id,
    last_error=p_error,
    ready_at=now()+make_interval(secs=>LEAST(3600,30*(1<<LEAST(attempts,7)))),
    stopped_at=CASE WHEN p_error IN ('invalid_address','provider_rejected','invalid_payload') THEN now() END,
    receipt_token=CASE WHEN p_provider_id IS NOT NULL OR p_error IN ('invalid_address','provider_rejected','invalid_payload')
      THEN NULL ELSE receipt_token END,
    lease=NULL,lease_until=NULL
  WHERE id=p_id AND lease=p_lease AND stopped_at IS NULL AND accepted_at IS NULL;
  RETURN FOUND;
END $$;

-- statement
CREATE FUNCTION ryg.notification_operations() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object(
    'sales',(SELECT count(*) FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id WHERE cs.state='paid'),
    'review',(SELECT count(*) FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id WHERE cs.state='review'),
    'mail',(SELECT jsonb_build_object('accepted',count(*) FILTER (WHERE accepted_at IS NOT NULL),
      'queued',count(*) FILTER (WHERE accepted_at IS NULL AND stopped_at IS NULL),
      'attention',count(*) FILTER (WHERE stopped_at IS NOT NULL AND last_error IS DISTINCT FROM 'payment_inactive'))
      FROM ryg.notification_outbox),
    'awards',COALESCE((SELECT jsonb_agg(jsonb_build_object('amount',p.amount_clp,'mode',p.awarded_via,
      'date',p.awarded_at,'code',left(p.winner_reveal::text,8)||'-'||right(p.winner_reveal::text,4),
      'email',contact.email,'phone',contact.phone,'eligible',entry.voided_at IS NULL,
      'alert',CASE WHEN n.accepted_at IS NOT NULL THEN 'accepted' WHEN n.stopped_at IS NOT NULL THEN 'attention' ELSE 'queued' END)
      ORDER BY p.awarded_at DESC)
      FROM ryg.public_prizes p JOIN ryg.draw_entries entry ON entry.reveal_id=p.winner_reveal
      JOIN ryg.public_reveals contact ON contact.reveal_id=entry.reveal_id
      LEFT JOIN ryg.notification_outbox n ON n.campaign_id=p.campaign_id AND n.prize_position=p.position),'[]'::jsonb))
$$;

-- statement
REVOKE ALL ON ryg.notification_outbox,ryg.gift_access_aliases FROM PUBLIC;

-- statement
REVOKE EXECUTE ON FUNCTION ryg.enqueue_payment_receipt(),ryg.enqueue_prize_alert(),
  ryg.checkout_auth_hash(uuid,text),ryg.publish_authenticated_card(uuid,text,text,smallint),ryg.resolve_public_gift_hash(text),
  ryg.claim_notifications(uuid,text,integer),ryg.finish_notification(uuid,uuid,text,text),ryg.notification_operations() FROM PUBLIC;

-- statement
GRANT EXECUTE ON FUNCTION ryg.checkout_auth_hash(uuid,text),ryg.publish_authenticated_card(uuid,text,text,smallint),
  ryg.resolve_public_gift_hash(text),ryg.claim_notifications(uuid,text,integer),ryg.finish_notification(uuid,uuid,text,text),
  ryg.notification_operations() TO ryg_checkout_access;

COMMIT;
