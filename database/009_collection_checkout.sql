-- Preserve existing purchases and apply before deploying the illustrated collection.
BEGIN;

-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
ALTER TABLE ryg.cards ADD COLUMN slot smallint NOT NULL DEFAULT 1 CHECK (slot BETWEEN 1 AND 3),
  DROP CONSTRAINT cards_order_id_key, ADD UNIQUE(order_id,slot);
ALTER TABLE ryg.reveals ADD COLUMN slot smallint NOT NULL DEFAULT 1 CHECK (slot BETWEEN 1 AND 3),
  DROP CONSTRAINT reveals_order_id_beneficiary_key, ADD UNIQUE(order_id,beneficiary,slot);
ALTER TABLE ryg.cards DROP CONSTRAINT cards_design_code_check,
  ADD CHECK (design_code IN ('navidad','nuevo','secreto','duende'));
ALTER TABLE ryg.checkout_sessions DROP CONSTRAINT checkout_sessions_issued_scratches_check,
  ADD CHECK (issued_scratches BETWEEN 0 AND 3);
INSERT INTO ryg.products(code,title,price_clp,buyer_reveals,recipient_reveals,available)
  VALUES('triple','Tres tarjetas individuales · 3×2',1980,1,0,false);

-- statement
CREATE FUNCTION ryg.fulfill_triple_cards() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item jsonb; card_slot smallint; first_entry ryg.draw_entries; scratch uuid;
BEGIN
  IF jsonb_typeof(NEW.card->'extras') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.card->'extras')<>2 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='three card designs required';
  END IF;
  SELECT e.* INTO first_entry FROM ryg.draw_entries e
    JOIN ryg.reveals r ON r.id=e.reveal_id
    WHERE r.order_id=NEW.id AND r.slot=1 AND r.beneficiary='buyer';
  FOR card_slot IN 2..3 LOOP
    item := (NEW.card->'extras')->(card_slot-2);
    INSERT INTO ryg.cards(order_id,slot,design_code,sender,recipient,message,secret_sender)
      VALUES(NEW.id,card_slot,item->>'design',item->>'sender',item->>'recipient',item->>'message',item->>'design'='secreto');
    INSERT INTO ryg.reveals(order_id,beneficiary,slot) VALUES(NEW.id,'buyer',card_slot) RETURNING id INTO scratch;
    INSERT INTO ryg.public_reveals(reveal_id,email,phone) VALUES(scratch,NEW.email,NEW.phone);
    IF first_entry.reveal_id IS NOT NULL THEN
      INSERT INTO ryg.draw_entries(reveal_id,campaign_id,participant_id,entered_at)
        VALUES(scratch,first_entry.campaign_id,first_entry.participant_id,first_entry.entered_at);
    END IF;
  END LOOP;
  NEW.issued_scratches := 3;
  RETURN NEW;
END $$;
CREATE TRIGGER fulfill_triple_cards BEFORE UPDATE OF state ON ryg.checkout_sessions FOR EACH ROW
  WHEN (NEW.product_code='triple' AND OLD.state IS DISTINCT FROM NEW.state AND NEW.state='paid')
  EXECUTE FUNCTION ryg.fulfill_triple_cards();

-- statement
CREATE OR REPLACE FUNCTION ryg.get_public_checkout(p_order uuid,p_key text)
RETURNS TABLE(id uuid,state text,product_code text,total_clp integer,issued_scratches smallint,card jsonb,entry uuid,receipt_public boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT cs.id,cs.state,cs.product_code,cs.total_clp,cs.issued_scratches,
    CASE WHEN cs.state='paid' AND c.id IS NOT NULL THEN jsonb_build_object('design',c.design_code,'sender',c.sender,'recipient',c.recipient,'message',c.message) END,
    e.reveal_id,true
  FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id
  LEFT JOIN ryg.cards c ON c.order_id=cs.id AND c.slot=1
  LEFT JOIN ryg.reveals r ON r.order_id=cs.id AND r.beneficiary='buyer' AND r.slot=1
  LEFT JOIN ryg.draw_entries e ON e.reveal_id=r.id AND e.voided_at IS NULL
  WHERE cs.id=p_order AND cs.key_hash=p_key
$$;

-- statement
CREATE FUNCTION ryg.get_public_cards(p_order uuid,p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('slot',c.slot,'design',c.design_code,
    'sender',c.sender,'recipient',c.recipient,'message',c.message,'entry',e.reveal_id,
    'revealed',pr.scratched_at IS NOT NULL,'amount',COALESCE(p.amount_clp,0)) ORDER BY c.slot),'[]'::jsonb)
  FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id
  JOIN ryg.cards c ON c.order_id=cs.id
  JOIN ryg.reveals r ON r.order_id=cs.id AND r.slot=c.slot AND r.beneficiary='buyer'
  LEFT JOIN ryg.public_reveals pr ON pr.reveal_id=r.id
  LEFT JOIN ryg.draw_entries e ON e.reveal_id=r.id AND e.voided_at IS NULL
  LEFT JOIN ryg.public_prizes p ON p.winner_reveal=r.id AND p.awarded_via='instant' AND p.campaign_id=o.campaign_id
  WHERE cs.id=p_order AND cs.key_hash=p_key AND cs.state='paid'
$$;

-- statement
CREATE FUNCTION ryg.publish_slotted_card(p_order uuid,p_key text,p_share text,p_slot smallint) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  WITH updated AS (
    UPDATE ryg.cards c SET share_token_hash=p_share,disposition='shared'
    FROM ryg.checkout_sessions cs,ryg.public_orders o
    WHERE cs.id=p_order AND cs.key_hash=p_key AND cs.state='paid' AND c.order_id=cs.id AND c.slot=p_slot AND o.checkout_id=cs.id
      AND p_share ~ '^[a-f0-9]{64}$' AND (c.share_token_hash IS NULL OR c.share_token_hash=p_share)
    RETURNING 1
  ) SELECT EXISTS(SELECT 1 FROM updated)
$$;
CREATE OR REPLACE FUNCTION ryg.publish_public_card(p_order uuid,p_key text,p_share text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT ryg.publish_slotted_card(p_order,p_key,p_share,1::smallint)
$$;

-- statement
CREATE FUNCTION ryg.reveal_slotted_scratch(p_order uuid,p_key text,p_share text,p_email text,p_phone text,p_slot smallint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE checkout ryg.checkout_sessions; scratch ryg.reveals; contact ryg.public_reveals; entry ryg.draw_entries;
  sale ryg.public_sales; campaign ryg.campaigns; prize ryg.public_prizes; guest uuid; revenue bigint;
  goal bigint; next_attempt integer; kind text := 'buyer'; winner_amount integer; random_value bigint; random_limit bigint;
BEGIN
  IF p_share IS NOT NULL THEN
    kind := 'recipient';
    SELECT c.order_id,c.slot INTO p_order,p_slot FROM ryg.cards c WHERE c.share_token_hash=p_share AND c.disposition='shared';
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  SELECT cs.* INTO checkout FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id
    WHERE cs.id=p_order AND cs.state='paid' AND (kind='recipient' OR cs.key_hash=p_key) FOR UPDATE OF cs;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO scratch FROM ryg.reveals r WHERE r.order_id=p_order AND r.beneficiary=kind AND r.slot=p_slot AND r.state<>'void';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT s.* INTO sale FROM ryg.public_sales s JOIN ryg.public_orders o ON o.campaign_id=s.campaign_id
    WHERE o.checkout_id=p_order FOR UPDATE OF s;
  SELECT * INTO campaign FROM ryg.campaigns c WHERE c.id=sale.campaign_id;
  SELECT * INTO contact FROM ryg.public_reveals r WHERE r.reveal_id=scratch.id;
  IF kind='recipient' AND FOUND AND (contact.email IS DISTINCT FROM p_email OR contact.phone IS DISTINCT FROM p_phone) THEN
    RETURN jsonb_build_object('state','claimed');
  END IF;
  SELECT * INTO entry FROM ryg.draw_entries e WHERE e.reveal_id=scratch.id AND e.voided_at IS NULL;
  IF contact.scratched_at IS NOT NULL THEN
    SELECT pr.amount_clp INTO winner_amount FROM ryg.public_prizes pr WHERE pr.winner_reveal=scratch.id AND pr.awarded_via='instant';
    RETURN jsonb_build_object('state','revealed','entry',entry.reveal_id,'amount',COALESCE(winner_amount,0));
  END IF;
  IF campaign.status<>'active' OR now()>=campaign.end_at OR sale.drawn_at IS NOT NULL THEN
    RETURN jsonb_build_object('state','closed','entry',entry.reveal_id);
  END IF;
  IF kind='recipient' AND contact.reveal_id IS NULL THEN
    IF p_email IS NULL AND p_phone IS NULL THEN RETURN NULL; END IF;
    INSERT INTO ryg.public_reveals(reveal_id,email,phone) VALUES(scratch.id,p_email,p_phone);
    INSERT INTO ryg.accounts(auth_subject) VALUES('guest:' || scratch.id::text) RETURNING id INTO guest;
    INSERT INTO ryg.draw_entries(reveal_id,campaign_id,participant_id,entered_at)
      VALUES(scratch.id,campaign.id,guest,now()) RETURNING * INTO entry;
  END IF;
  IF entry.reveal_id IS NULL THEN RETURN jsonb_build_object('state','closed'); END IF;

  SELECT * INTO prize FROM ryg.public_prizes pr WHERE pr.campaign_id=campaign.id AND pr.position>0 AND pr.winner_reveal IS NULL
    ORDER BY pr.position LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','registered','entry',entry.reveal_id); END IF;
  SELECT sum(pr.amount_clp*5/2) INTO goal FROM ryg.public_prizes pr
    WHERE pr.campaign_id=campaign.id AND pr.position BETWEEN 1 AND prize.position;
  revenue := ryg.revenue_for_campaign(campaign.id);
  IF revenue<goal THEN RETURN jsonb_build_object('state','waiting','entry',entry.reveal_id); END IF;

  IF prize.target_reveal IS NULL THEN
    -- The first 32 bits of a random UUID are uniform. Reject the leftover range to keep every slot equally likely.
    random_limit := 4294967296 - (4294967296 % sale.instant_window);
    LOOP
      random_value := ('x' || left(gen_random_uuid()::text,8))::bit(32)::bigint;
      EXIT WHEN random_value<random_limit;
    END LOOP;
    prize.target_reveal := sale.eligible_reveals+1+(random_value % sale.instant_window)::integer;
    UPDATE ryg.public_prizes pr SET target_reveal=prize.target_reveal,activated_at=now()
      WHERE pr.campaign_id=campaign.id AND pr.position=prize.position;
    INSERT INTO ryg.audit_events(action,entity_type,entity_id,details)
      VALUES('instant_prize_activated','campaign',campaign.id::text,jsonb_build_object('position',prize.position,'revenue',revenue,'target',prize.target_reveal));
  END IF;
  UPDATE ryg.public_sales s SET eligible_reveals=s.eligible_reveals+1 WHERE s.campaign_id=campaign.id RETURNING s.eligible_reveals INTO next_attempt;
  UPDATE ryg.public_reveals r SET scratched_at=now(),attempt=next_attempt WHERE r.reveal_id=scratch.id;
  IF next_attempt=prize.target_reveal THEN
    UPDATE ryg.public_prizes pr SET winner_reveal=scratch.id,awarded_via='instant',awarded_at=now()
      WHERE pr.campaign_id=campaign.id AND pr.position=prize.position;
    INSERT INTO ryg.audit_events(action,entity_type,entity_id,details)
      VALUES('instant_prize_awarded','reveal',scratch.id::text,jsonb_build_object('position',prize.position,'amount',prize.amount_clp));
    winner_amount := prize.amount_clp;
  END IF;
  RETURN jsonb_build_object('state','revealed','entry',entry.reveal_id,'amount',COALESCE(winner_amount,0));
END $$;
CREATE OR REPLACE FUNCTION ryg.reveal_public_scratch(p_order uuid,p_key text,p_share text,p_email text,p_phone text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT ryg.reveal_slotted_scratch(p_order,p_key,p_share,p_email,p_phone,1::smallint)
$$;

-- statement
CREATE FUNCTION ryg.public_instant_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('amount',p.amount_clp,'remaining',GREATEST(0,
    (SELECT sum(pr.amount_clp::bigint*5/2) FROM ryg.public_prizes pr
      WHERE pr.campaign_id=a.campaign AND pr.position BETWEEN 1 AND p.position)
      - ryg.revenue_for_campaign(a.campaign)))
  FROM ryg.public_offer() a JOIN LATERAL
    (SELECT amount_clp,position FROM ryg.public_prizes
      WHERE campaign_id=a.campaign AND position>0 AND winner_reveal IS NULL
      ORDER BY position LIMIT 1) p ON true
$$;

-- statement
REVOKE EXECUTE ON FUNCTION ryg.fulfill_triple_cards(), ryg.get_public_cards(uuid,text),
  ryg.publish_slotted_card(uuid,text,text,smallint), ryg.reveal_slotted_scratch(uuid,text,text,text,text,smallint),
  ryg.public_instant_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ryg.get_public_cards(uuid,text), ryg.publish_slotted_card(uuid,text,text,smallint),
  ryg.reveal_slotted_scratch(uuid,text,text,text,text,smallint), ryg.public_instant_status() TO ryg_checkout_access;
COMMIT;
