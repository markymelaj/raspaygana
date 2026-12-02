-- Run as owner on the dedicated production database after publishing the December offer page.
DO $$
DECLARE campaign_key uuid; close_at timestamptz; draw_at timestamptz;
BEGIN
  IF current_database()<>'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF;
  IF EXISTS(SELECT 1 FROM ryg.public_sales) OR EXISTS(SELECT 1 FROM ryg.public_orders) THEN
    RAISE EXCEPTION 'An existing public sale must be preserved';
  END IF;
  IF (SELECT count(*) FROM ryg.products p WHERE (p.code,p.price_clp,p.buyer_reveals,p.recipient_reveals) IN
      (('single',990,1,0),('duo',1490,1,1),('premium',1990,1,0)))<>3 THEN
    RAISE EXCEPTION 'Unexpected product prices or entitlements';
  END IF;
  close_at := make_timestamptz(2026,12,31,22,30,0,'America/Santiago');
  draw_at := make_timestamptz(2026,12,31,23,0,0,'America/Santiago');
  IF now()>=close_at THEN RAISE EXCEPTION 'Campaign window has ended'; END IF;

  INSERT INTO ryg.campaigns(name,terms_version,start_at,end_at,status,funded_clp,claim_days,delivery_business_days)
    VALUES('Diciembre viene lleno de regalos','diciembre-2026-v1',now(),close_at,'active',630000,10,2)
    RETURNING id INTO campaign_key;
  INSERT INTO ryg.public_sales(campaign_id,terms_path,draw_at,instant_window)
    VALUES(campaign_key,'/bases/diciembre-2026.html',draw_at,20);
  INSERT INTO ryg.public_prizes(campaign_id,position,amount_clp)
    SELECT campaign_key,(prize.ordinality-1)::smallint,prize.amount_clp
    FROM unnest(ARRAY[500000,10000,2000,2000,2000,2000,2000,5000,5000,5000,5000,10000,10000,20000,50000])
      WITH ORDINALITY AS prize(amount_clp,ordinality);

  UPDATE ryg.products SET available=true WHERE code IN ('single','duo','premium');
  UPDATE ryg.public_sales SET sales_open=true WHERE campaign_id=campaign_key;
  IF NOT EXISTS(SELECT 1 FROM ryg.public_offer() o WHERE o.campaign=campaign_key) THEN
    RAISE EXCEPTION 'Campaign did not become available';
  END IF;
  INSERT INTO ryg.audit_events(action,entity_type,entity_id,details)
    VALUES('december_2026_public_sales_opened','campaign',campaign_key::text,
      jsonb_build_object('closes_at',close_at,'draw_at',draw_at,'prize_count',15,'funded_clp',630000,'instant_window',20));
END $$;
