-- Publish only masked winning codes. The checkout role can run the draw after its cutoff only.
BEGIN;
-- statement
DO $$ BEGIN IF current_database()<>'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
ALTER TABLE ryg.public_prizes DROP CONSTRAINT public_prizes_campaign_id_winner_reveal_awarded_via_key;

-- statement
CREATE UNIQUE INDEX public_prizes_one_instant_per_scratch ON ryg.public_prizes(campaign_id,winner_reveal) WHERE awarded_via='instant';

-- statement
CREATE OR REPLACE FUNCTION ryg.draw_public_campaign(p_campaign uuid) RETURNS integer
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
      WHERE e.campaign_id=p_campaign AND e.voided_at IS NULL
      ORDER BY CASE WHEN mode='year_end' THEN 0 ELSE (SELECT count(*) FROM ryg.public_prizes awarded
        WHERE awarded.campaign_id=p_campaign AND awarded.awarded_via='complementary' AND awarded.winner_reveal=e.reveal_id) END,
        gen_random_uuid() LIMIT 1;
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
CREATE FUNCTION ryg.public_draw_results() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sale ryg.public_sales;
BEGIN
  SELECT s.* INTO sale FROM ryg.public_sales s JOIN ryg.campaigns c ON c.id=s.campaign_id
    WHERE c.status='active' OR s.drawn_at IS NOT NULL ORDER BY c.start_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','unavailable'); END IF;
  IF sale.drawn_at IS NULL AND now()>=sale.draw_at THEN
    PERFORM ryg.draw_public_campaign(sale.campaign_id);
    SELECT s.drawn_at INTO sale.drawn_at FROM ryg.public_sales s WHERE s.campaign_id=sale.campaign_id;
  END IF;
  IF sale.drawn_at IS NULL THEN RETURN jsonb_build_object('state','scheduled','scheduledAt',sale.draw_at); END IF;
  RETURN jsonb_build_object('state','published','scheduledAt',sale.draw_at,'publishedAt',sale.drawn_at,
    'winners',COALESCE((SELECT jsonb_agg(jsonb_build_object('amount',p.amount_clp,'mode',p.awarded_via,
      'code',left(p.winner_reveal::text,8)||'-'||right(p.winner_reveal::text,4)) ORDER BY p.position)
      FROM ryg.public_prizes p WHERE p.campaign_id=sale.campaign_id AND p.winner_reveal IS NOT NULL),'[]'::jsonb));
END $$;

-- statement
REVOKE EXECUTE ON FUNCTION ryg.public_draw_results() FROM PUBLIC;

-- statement
GRANT EXECUTE ON FUNCTION ryg.public_draw_results() TO ryg_checkout_access;
COMMIT;
