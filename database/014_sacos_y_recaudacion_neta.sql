-- Add one product and track net payments before allocating instant prizes.
BEGIN;
-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
INSERT INTO ryg.products(code,title,price_clp,buyer_reveals,recipient_reveals,available)
  VALUES('saco','Sacos de los Viejitos Pascueros',1000,1,1,false);

-- statement
ALTER TABLE ryg.store_events DROP CONSTRAINT store_events_check,
  ADD CONSTRAINT store_events_check CHECK ((event='visit' AND product='') OR
    (event='selection' AND product IN ('single','duo','premium','triple','saco')));

-- statement
CREATE OR REPLACE FUNCTION ryg.record_store_event(p_session uuid,p_event text,p_product text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  INSERT INTO ryg.store_events(session_id,event,product)
    SELECT DISTINCT p_session,v.event,v.product
    FROM (VALUES(p_event,p_product),('visit','')) AS v(event,product)
    WHERE p_session IS NOT NULL AND
      ((p_event='visit' AND p_product='') OR (p_event='selection' AND p_product IN ('single','duo','premium','triple','saco')))
      AND EXISTS (SELECT 1 FROM ryg.public_offer())
    ON CONFLICT DO NOTHING
$$;

-- statement
CREATE OR REPLACE FUNCTION ryg.get_public_gift(p_share text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('design',c.design_code,'sender',CASE WHEN c.secret_sender THEN NULL ELSE c.sender END,
    'recipient',c.recipient,'message',c.message,'duo',cs.product_code IN ('duo','saco'),'saco',cs.product_code='saco',
    'claimed',EXISTS(SELECT 1 FROM ryg.reveals r JOIN ryg.public_reveals pr ON pr.reveal_id=r.id WHERE r.order_id=cs.id AND r.beneficiary='recipient'))
  FROM ryg.cards c JOIN ryg.checkout_sessions cs ON cs.id=c.order_id JOIN ryg.public_orders o ON o.checkout_id=cs.id
  WHERE c.share_token_hash=p_share AND c.disposition='shared' AND cs.state='paid'
$$;

-- statement
ALTER TABLE ryg.public_orders ADD COLUMN mp_net_clp integer CHECK(mp_net_clp>=0),
  ADD COLUMN mp_net_updated_at timestamptz;

-- statement
CREATE FUNCTION ryg.settle_net_public_checkout(p_order uuid,p_payment text,p_amount integer,p_state text,
  p_refunded integer,p_updated timestamptz,p_approved timestamptz,p_net integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_state text;
BEGIN
  current_state := ryg.settle_public_checkout(p_order,p_payment,p_amount,p_state,p_refunded,p_updated,p_approved);
  IF current_state='paid' AND p_state='approved' AND p_refunded=0 AND p_net BETWEEN 0 AND p_amount AND EXISTS (
    SELECT 1 FROM ryg.checkout_sessions cs JOIN ryg.checkout_payments p
      ON p.payment_id=cs.primary_payment_id AND p.checkout_id=cs.id
    WHERE cs.id=p_order AND cs.primary_payment_id=p_payment AND p.provider_updated_at=p_updated
  ) THEN
    PERFORM 1 FROM ryg.public_sales s JOIN ryg.public_orders o ON o.campaign_id=s.campaign_id
      WHERE o.checkout_id=p_order FOR UPDATE OF s;
    UPDATE ryg.public_orders SET mp_net_clp=p_net,mp_net_updated_at=p_updated
      WHERE checkout_id=p_order AND (mp_net_updated_at IS NULL OR mp_net_updated_at<p_updated);
  END IF;
  RETURN current_state;
END $$;

-- statement
REVOKE EXECUTE ON FUNCTION ryg.settle_net_public_checkout(uuid,text,integer,text,integer,timestamptz,timestamptz,integer) FROM PUBLIC;

-- statement
GRANT EXECUTE ON FUNCTION ryg.settle_net_public_checkout(uuid,text,integer,text,integer,timestamptz,timestamptz,integer) TO ryg_checkout_access;

-- statement
CREATE OR REPLACE FUNCTION ryg.revenue_for_campaign(p_campaign uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT COALESCE(sum(GREATEST(0,o.mp_net_clp-COALESCE(a.commission_clp,0))),0)
  FROM ryg.public_orders o
  JOIN ryg.checkout_sessions cs ON cs.id=o.checkout_id AND cs.state='paid'
  JOIN ryg.campaigns c ON c.id=o.campaign_id AND o.approved_at>=c.start_at AND o.approved_at<c.end_at
  LEFT JOIN ryg.attributed_sales a ON a.checkout_id=o.checkout_id
  WHERE o.campaign_id=p_campaign AND o.mp_net_clp IS NOT NULL
$$;
COMMIT;
