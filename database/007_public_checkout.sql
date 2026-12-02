-- Apply as schema owner after 006. The migration is closed by default.
BEGIN;
-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
ALTER TABLE ryg.accounts ALTER COLUMN email DROP NOT NULL,
  ADD CONSTRAINT accounts_registered_email CHECK (email IS NOT NULL OR (role='buyer' AND auth_subject LIKE 'guest:%'));

-- statement
ALTER TABLE ryg.products DROP CONSTRAINT products_available_check;

-- statement
CREATE TABLE ryg.public_sales (
  campaign_id uuid PRIMARY KEY REFERENCES ryg.campaigns(id),
  terms_path text NOT NULL CHECK (terms_path ~ '^/bases/[a-z0-9-]+\.html$'),
  draw_at timestamptz NOT NULL,
  instant_window integer NOT NULL CHECK (instant_window BETWEEN 1 AND 100000),
  eligible_reveals integer NOT NULL DEFAULT 0 CHECK (eligible_reveals>=0),
  sales_open boolean NOT NULL DEFAULT false,
  drawn_at timestamptz
);
-- statement
CREATE UNIQUE INDEX ryg_one_open_public_campaign ON ryg.public_sales (sales_open) WHERE sales_open;

-- statement
CREATE TABLE ryg.public_orders (
  checkout_id uuid PRIMARY KEY REFERENCES ryg.checkout_sessions(id),
  campaign_id uuid NOT NULL REFERENCES ryg.public_sales(campaign_id),
  approved_at timestamptz
);
-- statement
CREATE INDEX public_orders_campaign ON ryg.public_orders(campaign_id,approved_at);

-- statement
CREATE TABLE ryg.public_prizes (
  campaign_id uuid NOT NULL REFERENCES ryg.public_sales(campaign_id),
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 14),
  amount_clp integer NOT NULL CHECK (amount_clp IN (2000,5000,10000,20000,50000,500000)),
  target_reveal integer CHECK(target_reveal>0),
  activated_at timestamptz,
  winner_reveal uuid REFERENCES ryg.draw_entries(reveal_id),
  awarded_via text CHECK (awarded_via IN ('instant','complementary','year_end')),
  awarded_at timestamptz,
  PRIMARY KEY (campaign_id,position),
  CHECK ((position=0) = (amount_clp=500000)),
  CHECK ((target_reveal IS NULL) = (activated_at IS NULL)),
  CHECK ((winner_reveal IS NULL AND awarded_via IS NULL AND awarded_at IS NULL) OR
    (winner_reveal IS NOT NULL AND awarded_via IS NOT NULL AND awarded_at IS NOT NULL)),
  UNIQUE (campaign_id,winner_reveal,awarded_via)
);

-- statement
CREATE TABLE ryg.public_reveals (
  reveal_id uuid PRIMARY KEY REFERENCES ryg.reveals(id),
  email text CHECK (length(email) BETWEEN 1 AND 254),
  phone text CHECK (phone ~ '^\+56[2-9][0-9]{8}$'),
  scratched_at timestamptz,
  attempt integer CHECK (attempt>0),
  CHECK (email IS NOT NULL OR phone IS NOT NULL),
  CHECK ((scratched_at IS NULL) = (attempt IS NULL))
);

-- statement
CREATE FUNCTION ryg.public_offer()
RETURNS TABLE(campaign uuid,terms text,terms_version text,products jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT c.id,s.terms_path,c.terms_version,p.products
  FROM ryg.public_sales s JOIN ryg.campaigns c ON c.id=s.campaign_id
  CROSS JOIN LATERAL (SELECT jsonb_object_agg(code,price_clp ORDER BY code) AS products FROM ryg.products WHERE available) p
  WHERE s.sales_open AND c.status='active' AND s.drawn_at IS NULL
    AND c.start_at<=now() AND c.end_at>now() AND c.end_at<=s.draw_at AND c.funded_clp>=630000
    AND p.products IS NOT NULL
    AND (SELECT array_agg(pr.amount_clp ORDER BY pr.amount_clp) FROM ryg.public_prizes pr WHERE pr.campaign_id=c.id)
      = ARRAY[2000,2000,2000,2000,2000,5000,5000,5000,5000,10000,10000,10000,20000,50000,500000]
$$;

-- statement
CREATE FUNCTION ryg.create_public_checkout(p_key text,p_intent text,p_product text,p_email text,p_phone text,p_card jsonb,p_terms text)
RETURNS TABLE(id uuid,product_code text,total_clp integer,email text,state text,preference_url text,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE offer record; checkout ryg.checkout_sessions; buyer uuid; cutoff timestamptz; chosen record;
BEGIN
  SELECT * INTO offer FROM ryg.public_offer() a WHERE a.terms_version=p_terms;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT p.code,p.price_clp INTO chosen FROM ryg.products p WHERE p.available AND p.code=p_product;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT c.end_at INTO cutoff FROM ryg.campaigns c WHERE c.id=offer.campaign;
  INSERT INTO ryg.checkout_sessions(key_hash,intent_hash,product_code,total_clp,email,phone,card,expires_at)
    VALUES(p_key,p_intent,chosen.code,chosen.price_clp,p_email,p_phone,p_card,LEAST(now()+interval '30 minutes',cutoff))
    ON CONFLICT(key_hash) DO NOTHING RETURNING * INTO checkout;
  IF FOUND THEN
    INSERT INTO ryg.public_orders(checkout_id,campaign_id) VALUES(checkout.id,offer.campaign);
    INSERT INTO ryg.accounts(auth_subject) VALUES('guest:' || checkout.id::text) RETURNING ryg.accounts.id INTO buyer;
    INSERT INTO ryg.orders(id,buyer_id,product_code,total_clp,idempotency_key)
      VALUES(checkout.id,buyer,checkout.product_code,checkout.total_clp,p_key);
    INSERT INTO ryg.audit_events(actor_id,action,entity_type,entity_id,details)
      VALUES(buyer,'public_purchase_terms_accepted','order',checkout.id::text,jsonb_build_object('version',p_terms));
  ELSE
    SELECT cs.* INTO checkout FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id
      WHERE cs.key_hash=p_key AND cs.intent_hash=p_intent AND o.campaign_id=offer.campaign;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  RETURN QUERY SELECT checkout.id,checkout.product_code,checkout.total_clp,checkout.email,
    checkout.state,checkout.preference_url,checkout.expires_at;
END $$;

-- statement
CREATE FUNCTION ryg.claim_public_checkout(p_order uuid)
RETURNS TABLE(id uuid,product_code text,total_clp integer,email text,expires_at timestamptz,title text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE ryg.checkout_sessions cs SET preference_started_at=now()
  FROM ryg.public_orders o, ryg.products p, ryg.public_offer() active
  WHERE o.checkout_id=cs.id AND p.code=cs.product_code AND p.available AND o.campaign_id=active.campaign
    AND cs.id=p_order AND cs.state='created' AND cs.expires_at>now() AND cs.preference_id IS NULL
    AND (cs.preference_started_at IS NULL OR cs.preference_started_at<now()-interval '35 seconds')
  RETURNING cs.id,cs.product_code,cs.total_clp,cs.email,cs.expires_at,p.title
$$;

-- statement
CREATE FUNCTION ryg.settle_public_checkout(p_order uuid,p_payment text,p_amount integer,p_state text,
  p_refunded integer,p_updated timestamptz,p_approved timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE order_campaign ryg.public_orders; checkout ryg.checkout_sessions; existing_payment ryg.checkout_payments;
  campaign ryg.campaigns; buyer uuid; buyer_reveal uuid; recipient_count smallint; next_state text;
BEGIN
  SELECT * INTO order_campaign FROM ryg.public_orders o WHERE o.checkout_id=p_order;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;
  SELECT * INTO checkout FROM ryg.checkout_sessions cs WHERE cs.id=p_order FOR UPDATE;
  IF p_amount IS DISTINCT FROM checkout.total_clp OR checkout.preference_id IS NULL
    OR p_state IS NULL OR p_state NOT IN ('approved','pending','authorized','in_process','rejected','cancelled','refunded','charged_back','in_mediation')
    OR (p_state='approved' AND (p_approved IS NULL OR p_approved>p_updated)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='checkout payment mismatch';
  END IF;
  INSERT INTO ryg.checkout_payments VALUES(p_payment,p_order,p_state,p_amount,p_refunded,p_updated) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO existing_payment FROM ryg.checkout_payments p WHERE p.payment_id=p_payment;
    IF existing_payment.checkout_id<>p_order THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='conflicting payment'; END IF;
    IF existing_payment.provider_updated_at>=p_updated THEN RETURN checkout.state; END IF;
    UPDATE ryg.checkout_payments p SET provider_state=p_state,refunded_clp=p_refunded,provider_updated_at=p_updated WHERE p.payment_id=p_payment;
  END IF;

  IF checkout.state IN ('review','refunded') THEN RETURN checkout.state; END IF;
  IF p_state IN ('refunded','charged_back','in_mediation') OR p_refunded>0 THEN
    IF checkout.primary_payment_id IS NOT NULL AND checkout.primary_payment_id<>p_payment THEN RETURN checkout.state; END IF;
    next_state := CASE WHEN p_state='refunded' OR p_refunded=p_amount THEN 'refunded' ELSE 'review' END;
  ELSIF p_state='approved' AND checkout.primary_payment_id IS DISTINCT FROM p_payment THEN
    next_state := CASE WHEN checkout.primary_payment_id IS NULL THEN 'paid' ELSE 'review' END;
  ELSIF checkout.primary_payment_id IS NULL THEN
    IF checkout.state='rejected' AND p_state IN ('pending','authorized','in_process') THEN RETURN checkout.state; END IF;
    next_state := CASE WHEN p_state IN ('rejected','cancelled') THEN 'rejected' ELSE 'pending' END;
  ELSE
    RETURN checkout.state;
  END IF;

  -- All changes that alter campaign entries or revenue serialize with scratching and the draw.
  PERFORM 1 FROM ryg.public_sales s WHERE s.campaign_id=order_campaign.campaign_id FOR UPDATE;
  UPDATE ryg.orders o SET state=next_state WHERE o.id=p_order RETURNING o.buyer_id INTO buyer;
  IF next_state='paid' THEN
    SELECT p.recipient_reveals INTO recipient_count FROM ryg.products p WHERE p.code=checkout.product_code;
    INSERT INTO ryg.cards(order_id,design_code,sender,recipient,message,secret_sender)
      VALUES(p_order,checkout.card->>'design',checkout.card->>'sender',checkout.card->>'recipient',checkout.card->>'message',checkout.card->>'design'='secreto');
    INSERT INTO ryg.reveals(order_id,beneficiary) VALUES(p_order,'buyer') RETURNING id INTO buyer_reveal;
    INSERT INTO ryg.public_reveals(reveal_id,email,phone) VALUES(buyer_reveal,checkout.email,checkout.phone);
    IF recipient_count=1 THEN
      INSERT INTO ryg.reveals(order_id,beneficiary) VALUES(p_order,'recipient');
    END IF;
    SELECT * INTO campaign FROM ryg.campaigns c WHERE c.id=order_campaign.campaign_id;
    IF p_approved>=campaign.start_at AND p_approved<campaign.end_at
       AND EXISTS (SELECT 1 FROM ryg.public_sales s WHERE s.campaign_id=campaign.id AND s.drawn_at IS NULL) THEN
      INSERT INTO ryg.draw_entries(reveal_id,campaign_id,participant_id,entered_at) VALUES(buyer_reveal,campaign.id,buyer,p_approved);
    END IF;
    UPDATE ryg.public_orders SET approved_at=p_approved WHERE checkout_id=p_order;
    UPDATE ryg.checkout_sessions SET state='paid',primary_payment_id=p_payment,issued_scratches=1+recipient_count WHERE id=p_order;
  ELSE
    UPDATE ryg.checkout_sessions SET state=next_state,issued_scratches=0 WHERE id=p_order;
    IF next_state IN ('review','refunded') THEN
      UPDATE ryg.draw_entries e SET voided_at=now() FROM ryg.reveals r WHERE r.order_id=p_order AND e.reveal_id=r.id AND e.voided_at IS NULL;
      UPDATE ryg.reveals SET state='void' WHERE order_id=p_order;
    END IF;
  END IF;
  INSERT INTO ryg.audit_events(action,entity_type,entity_id,details)
    VALUES('public_mercadopago_reconciled','order',p_order::text,jsonb_build_object('state',next_state,'payment_id',p_payment));
  RETURN next_state;
END $$;

-- statement
CREATE FUNCTION ryg.get_public_checkout(p_order uuid,p_key text)
RETURNS TABLE(id uuid,state text,product_code text,total_clp integer,issued_scratches smallint,card jsonb,entry uuid,receipt_public boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT cs.id,cs.state,cs.product_code,cs.total_clp,cs.issued_scratches,
    CASE WHEN cs.state='paid' AND c.id IS NOT NULL THEN jsonb_build_object('design',c.design_code,'sender',c.sender,'recipient',c.recipient,'message',c.message) END,
    e.reveal_id,true
  FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id
  LEFT JOIN ryg.cards c ON c.order_id=cs.id
  LEFT JOIN ryg.reveals r ON r.order_id=cs.id AND r.beneficiary='buyer'
  LEFT JOIN ryg.draw_entries e ON e.reveal_id=r.id AND e.voided_at IS NULL
  WHERE cs.id=p_order AND cs.key_hash=p_key
$$;

-- statement
CREATE FUNCTION ryg.publish_public_card(p_order uuid,p_key text,p_share text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  WITH updated AS (
    UPDATE ryg.cards c SET share_token_hash=p_share,disposition='shared'
    FROM ryg.checkout_sessions cs,ryg.public_orders o
    WHERE cs.id=p_order AND cs.key_hash=p_key AND cs.state='paid' AND c.order_id=cs.id AND o.checkout_id=cs.id
      AND p_share ~ '^[a-f0-9]{64}$' AND (c.share_token_hash IS NULL OR c.share_token_hash=p_share)
    RETURNING 1
  ) SELECT EXISTS(SELECT 1 FROM updated)
$$;

-- statement
CREATE FUNCTION ryg.get_public_gift(p_share text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('design',c.design_code,'sender',CASE WHEN c.secret_sender THEN NULL ELSE c.sender END,
    'recipient',c.recipient,'message',c.message,'duo',cs.product_code='duo',
    'claimed',EXISTS(SELECT 1 FROM ryg.reveals r JOIN ryg.public_reveals pr ON pr.reveal_id=r.id WHERE r.order_id=cs.id AND r.beneficiary='recipient'))
  FROM ryg.cards c JOIN ryg.checkout_sessions cs ON cs.id=c.order_id JOIN ryg.public_orders o ON o.checkout_id=cs.id
  WHERE c.share_token_hash=p_share AND c.disposition='shared' AND cs.state='paid'
$$;

-- statement
CREATE FUNCTION ryg.revenue_for_campaign(p_campaign uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT COALESCE(sum(cs.total_clp),0) FROM ryg.public_orders o
  JOIN ryg.checkout_sessions cs ON cs.id=o.checkout_id AND cs.state='paid'
  JOIN ryg.campaigns c ON c.id=o.campaign_id AND o.approved_at>=c.start_at AND o.approved_at<c.end_at
  WHERE o.campaign_id=p_campaign
$$;

-- statement
CREATE FUNCTION ryg.reveal_public_scratch(p_order uuid,p_key text,p_share text,p_email text,p_phone text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE checkout ryg.checkout_sessions; scratch ryg.reveals; contact ryg.public_reveals; entry ryg.draw_entries;
  sale ryg.public_sales; campaign ryg.campaigns; prize ryg.public_prizes; guest uuid; revenue bigint;
  goal bigint; next_attempt integer; kind text := 'buyer'; winner_amount integer; random_value bigint; random_limit bigint;
BEGIN
  IF p_share IS NOT NULL THEN
    kind := 'recipient';
    SELECT c.order_id INTO p_order FROM ryg.cards c WHERE c.share_token_hash=p_share AND c.disposition='shared';
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  SELECT cs.* INTO checkout FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id
    WHERE cs.id=p_order AND cs.state='paid' AND (kind='recipient' OR cs.key_hash=p_key) FOR UPDATE OF cs;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO scratch FROM ryg.reveals r WHERE r.order_id=p_order AND r.beneficiary=kind AND r.state<>'void';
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

-- statement
CREATE FUNCTION ryg.draw_public_campaign(p_campaign uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sale ryg.public_sales; prize ryg.public_prizes; winner uuid; n integer:=0; mode text;
BEGIN
  SELECT * INTO sale FROM ryg.public_sales s WHERE s.campaign_id=p_campaign FOR UPDATE;
  IF NOT FOUND OR sale.drawn_at IS NOT NULL THEN RETURN 0; END IF;
  IF now()<sale.draw_at OR EXISTS (SELECT 1 FROM ryg.campaigns c WHERE c.id=p_campaign AND c.end_at>now()) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='draw before cutoff';
  END IF;
  FOR prize IN SELECT * FROM ryg.public_prizes p WHERE p.campaign_id=p_campaign AND p.winner_reveal IS NULL ORDER BY p.position LOOP
    mode := CASE WHEN prize.position=0 THEN 'year_end' ELSE 'complementary' END;
    SELECT e.reveal_id INTO winner FROM ryg.draw_entries e
      WHERE e.campaign_id=p_campaign AND e.voided_at IS NULL AND (mode='year_end' OR NOT EXISTS (
        SELECT 1 FROM ryg.public_prizes awarded WHERE awarded.campaign_id=p_campaign AND awarded.awarded_via='complementary'
        AND awarded.winner_reveal=e.reveal_id))
      ORDER BY gen_random_uuid() LIMIT 1;
    IF FOUND THEN
      UPDATE ryg.public_prizes p SET winner_reveal=winner,awarded_via=mode,awarded_at=now()
        WHERE p.campaign_id=p_campaign AND p.position=prize.position;
      n:=n+1;
      INSERT INTO ryg.audit_events(action,entity_type,entity_id,details)
        VALUES('public_draw_awarded','reveal',winner::text,jsonb_build_object('campaign',p_campaign,'position',prize.position,'amount',prize.amount_clp,'mode',mode));
    END IF;
  END LOOP;
  UPDATE ryg.public_sales SET drawn_at=now(),sales_open=false WHERE campaign_id=p_campaign;
  INSERT INTO ryg.audit_events(action,entity_type,entity_id,details)
    VALUES('public_draw_closed','campaign',p_campaign::text,jsonb_build_object('awarded',n));
  RETURN n;
END $$;

-- statement
REVOKE ALL ON ryg.public_sales,ryg.public_orders,ryg.public_prizes,ryg.public_reveals FROM PUBLIC;

-- statement
REVOKE EXECUTE ON FUNCTION ryg.public_offer(), ryg.create_public_checkout(text,text,text,text,text,jsonb,text),
  ryg.claim_public_checkout(uuid), ryg.settle_public_checkout(uuid,text,integer,text,integer,timestamptz,timestamptz),
  ryg.get_public_checkout(uuid,text), ryg.publish_public_card(uuid,text,text), ryg.get_public_gift(text), ryg.revenue_for_campaign(uuid),
  ryg.reveal_public_scratch(uuid,text,text,text,text), ryg.draw_public_campaign(uuid) FROM PUBLIC;

-- statement
GRANT EXECUTE ON FUNCTION ryg.public_offer(), ryg.create_public_checkout(text,text,text,text,text,jsonb,text),
  ryg.claim_public_checkout(uuid), ryg.settle_public_checkout(uuid,text,integer,text,integer,timestamptz,timestamptz),
  ryg.get_public_checkout(uuid,text), ryg.publish_public_card(uuid,text,text), ryg.get_public_gift(text),
  ryg.reveal_public_scratch(uuid,text,text,text,text) TO ryg_checkout_access;
COMMIT;
