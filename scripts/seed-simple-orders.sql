-- Merchant-scoped KDS simple test seed (2 orders: Smash Burger Doble + Iced Latte).
-- Expects transaction-local setting: SELECT set_config('x7.merchant_id', $1::text, true);

DO $$
DECLARE
  v_merchant_id INT;
  v_hot_station_id INT;
  v_main_product_id INT;
  v_main_variant_id INT;
  v_bev_product_id INT;
  v_bev_variant_id INT;
  v_order1_id INT;
  v_order2_id INT;
BEGIN
  v_merchant_id := NULLIF(current_setting('x7.merchant_id', true), '')::INT;
  IF v_merchant_id IS NULL THEN
    RAISE EXCEPTION 'Merchant ID is not set. Set x7.merchant_id before running this script.';
  END IF;

  -- Resolve Hot Line station for this merchant
  SELECT id INTO v_hot_station_id
  FROM kitchen_station
  WHERE merchant_id = v_merchant_id AND status = 'active'
  ORDER BY
    CASE WHEN name = 'Hot Line' THEN 0 WHEN station_type = 'HOT' THEN 1 ELSE 2 END,
    display_order ASC,
    id ASC
  LIMIT 1;

  IF v_hot_station_id IS NULL THEN
    RAISE EXCEPTION 'No active kitchen station (Hot Line) found for merchant %. Run npm run seed:demo first.', v_merchant_id;
  END IF;

  -- Resolve main course product ("Smash Burger Doble") & variant
  SELECT p.id INTO v_main_product_id
  FROM product p
  LEFT JOIN category c ON c.id = p."categoryId"
  WHERE p."merchantId" = v_merchant_id
    AND COALESCE(p."isActive", true) = true
    AND (p.name = 'Smash Burger Doble' OR LOWER(COALESCE(c.name, '')) LIKE '%main%')
  ORDER BY (p.name = 'Smash Burger Doble') DESC, p.id ASC
  LIMIT 1;

  IF v_main_product_id IS NULL THEN
    RAISE EXCEPTION 'Missing main course product (e.g. "Smash Burger Doble") for merchant %. Run npm run seed:demo first.', v_merchant_id;
  END IF;

  SELECT v.id INTO v_main_variant_id
  FROM variant v
  WHERE v."productId" = v_main_product_id AND COALESCE(v."isActive", true) = true
  ORDER BY v.id ASC
  LIMIT 1;

  -- Resolve beverage product ("Iced Latte") & variant
  SELECT p.id INTO v_bev_product_id
  FROM product p
  LEFT JOIN category c ON c.id = p."categoryId"
  WHERE p."merchantId" = v_merchant_id
    AND COALESCE(p."isActive", true) = true
    AND (
      p.name = 'Iced Latte'
      OR LOWER(COALESCE(c.name, '')) LIKE '%beverage%'
      OR LOWER(COALESCE(c.name, '')) LIKE '%drink%'
    )
  ORDER BY (p.name = 'Iced Latte') DESC, p.id ASC
  LIMIT 1;

  IF v_bev_product_id IS NULL THEN
    RAISE EXCEPTION 'Missing beverage product (e.g. "Iced Latte") for merchant %. Run npm run seed:demo first.', v_merchant_id;
  END IF;

  SELECT v.id INTO v_bev_variant_id
  FROM variant v
  WHERE v."productId" = v_bev_product_id AND COALESCE(v."isActive", true) = true
  ORDER BY v.id ASC
  LIMIT 1;

  -- Clear previous kitchen orders for this merchant only
  DELETE FROM kitchen_event_log
  WHERE kitchen_order_id IN (SELECT id FROM kitchen_order WHERE merchant_id = v_merchant_id)
     OR kitchen_order_item_id IN (
       SELECT koi.id
       FROM kitchen_order_item koi
       INNER JOIN kitchen_order ko ON ko.id = koi.kitchen_order_id
       WHERE ko.merchant_id = v_merchant_id
     );

  DELETE FROM kitchen_order_item
  WHERE kitchen_order_id IN (SELECT id FROM kitchen_order WHERE merchant_id = v_merchant_id);

  DELETE FROM kitchen_order
  WHERE merchant_id = v_merchant_id;

  -- Order 1: 1x Smash Burger Doble on Hot Line station
  INSERT INTO kitchen_order (merchant_id, station_id, priority, business_status, status, notes, started_at, created_at, updated_at)
  VALUES (v_merchant_id, v_hot_station_id, 0, 'pending', 'active', 'Table 1 • Station #KST-1 (Smash)', null, now() - interval '5 minutes', now())
  RETURNING id INTO v_order1_id;

  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, hold_until, status, notes, created_at, updated_at
  ) VALUES (
    v_order1_id, v_main_product_id, v_main_variant_id, 1, 0,
    'main_course', 'held', now() + interval '10 minutes', 'active', 'Medium rare, extra pickles', now() - interval '5 minutes', now()
  );

  -- Order 2: 1x Iced Latte on Hot Line station
  INSERT INTO kitchen_order (merchant_id, station_id, priority, business_status, status, notes, started_at, created_at, updated_at)
  VALUES (v_merchant_id, v_hot_station_id, 1, 'pending', 'active', 'Table 2 • Station #KST-1 (Latte)', null, now() - interval '3 minutes', now())
  RETURNING id INTO v_order2_id;

  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, status, notes, created_at, updated_at
  ) VALUES (
    v_order2_id, v_bev_product_id, v_bev_variant_id, 1, 0,
    'beverage', 'pending', 'active', 'Oat milk, less ice', now() - interval '3 minutes', now()
  );
END $$;
