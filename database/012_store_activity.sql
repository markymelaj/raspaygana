BEGIN;

-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
CREATE TABLE ryg.store_events (
  session_id uuid NOT NULL,
  event text NOT NULL,
  product text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(session_id,event,product),
  CHECK ((event='visit' AND product='') OR
    (event='selection' AND product IN ('single','duo','premium','triple')))
);

-- statement
CREATE INDEX store_events_created_at ON ryg.store_events(created_at);

-- statement
CREATE FUNCTION ryg.record_store_event(p_session uuid,p_event text,p_product text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  INSERT INTO ryg.store_events(session_id,event,product)
    SELECT DISTINCT p_session,v.event,v.product
    FROM (VALUES(p_event,p_product),('visit','')) AS v(event,product)
    WHERE p_session IS NOT NULL AND
      ((p_event='visit' AND p_product='') OR (p_event='selection' AND p_product IN ('single','duo','premium','triple')))
      AND EXISTS (SELECT 1 FROM ryg.public_offer())
    ON CONFLICT DO NOTHING
$$;

-- statement
CREATE FUNCTION ryg.store_activity(p_hours integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH bounds AS (
    SELECT now() AS ends, now()-make_interval(hours=>p_hours) AS starts
    WHERE p_hours IN (1,3,24)
  ), events AS (
    SELECT e.* FROM ryg.store_events e,bounds w WHERE e.created_at>=w.starts AND e.created_at<=w.ends
  ), orders AS (
    SELECT cs.created_at,cs.expires_at,cs.total_clp,cs.state,cs.preference_id,o.approved_at
    FROM ryg.checkout_sessions cs JOIN ryg.public_orders o ON o.checkout_id=cs.id CROSS JOIN bounds w
    WHERE cs.created_at>=w.starts OR o.approved_at>=w.starts
  ), hour_events AS (
    SELECT date_trunc('hour',created_at) AS hour,
      count(*) FILTER (WHERE event='visit') AS visits,
      count(DISTINCT session_id) FILTER (WHERE event='selection') AS interested
    FROM events GROUP BY 1
  ), hour_orders AS (
    SELECT date_trunc('hour',o.created_at) AS hour,count(*) AS started,count(o.preference_id) AS payment_links
    FROM orders o,bounds w WHERE o.created_at>=w.starts AND o.created_at<=w.ends GROUP BY 1
  ), hour_paid AS (
    SELECT date_trunc('hour',o.approved_at) AS hour,count(*) AS paid,sum(o.total_clp) AS revenue
    FROM orders o,bounds w WHERE o.state='paid' AND o.approved_at BETWEEN w.starts AND w.ends GROUP BY 1
  ), sales AS (
    SELECT count(*) FILTER (WHERE o.created_at BETWEEN w.starts AND w.ends) AS started,
      count(o.preference_id) FILTER (WHERE o.created_at BETWEEN w.starts AND w.ends) AS payment_links,
      count(*) FILTER (WHERE o.created_at BETWEEN w.starts AND w.ends AND o.preference_id IS NOT NULL
        AND o.state='created' AND o.expires_at>w.ends) AS waiting,
      count(*) FILTER (WHERE o.created_at BETWEEN w.starts AND w.ends AND o.state='pending') AS pending,
      count(*) FILTER (WHERE o.created_at BETWEEN w.starts AND w.ends AND o.preference_id IS NOT NULL
        AND o.state='created' AND o.expires_at<=w.ends) AS expired,
      count(*) FILTER (WHERE o.created_at BETWEEN w.starts AND w.ends AND o.state='rejected') AS rejected,
      count(*) FILTER (WHERE o.state='paid' AND o.approved_at BETWEEN w.starts AND w.ends) AS paid,
      COALESCE(sum(o.total_clp) FILTER (WHERE o.state='paid' AND o.approved_at BETWEEN w.starts AND w.ends),0) AS revenue
    FROM orders o,bounds w
  )
  SELECT jsonb_build_object(
    'startsAt',w.starts,'endsAt',w.ends,
    'firstVisitAt',(SELECT min(created_at) FROM ryg.store_events WHERE event='visit'),
    'visits',(SELECT count(*) FROM events WHERE event='visit'),
    'interested',(SELECT count(DISTINCT session_id) FROM events WHERE event='selection'),
    'sales',to_jsonb(s),
    'hours',(SELECT jsonb_agg(jsonb_build_object('startsAt',h.hour,'visits',COALESCE(e.visits,0),
        'interested',COALESCE(e.interested,0),'started',COALESCE(o.started,0),'paymentLinks',COALESCE(o.payment_links,0),
        'paid',COALESCE(p.paid,0),'revenue',COALESCE(p.revenue,0)) ORDER BY h.hour DESC)
      FROM generate_series(date_trunc('hour',w.starts),date_trunc('hour',w.ends),interval '1 hour') AS h(hour)
      LEFT JOIN hour_events e ON e.hour=h.hour
      LEFT JOIN hour_orders o ON o.hour=h.hour
      LEFT JOIN hour_paid p ON p.hour=h.hour))
  FROM bounds w CROSS JOIN sales s
$$;

-- statement
REVOKE ALL ON ryg.store_events FROM PUBLIC;

-- statement
REVOKE EXECUTE ON FUNCTION ryg.record_store_event(uuid,text,text),ryg.store_activity(integer) FROM PUBLIC;

-- statement
GRANT EXECUTE ON FUNCTION ryg.record_store_event(uuid,text,text),ryg.store_activity(integer) TO ryg_checkout_access;

COMMIT;
