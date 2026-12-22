-- Merchant-scoped KDS full multi-course test seed (8 orders across 4 stations).
-- Expects transaction-local setting: SELECT set_config('x7.merchant_id', $1::text, true);

DO $$
DECLARE
  v_merchant_id INT;
  v_station1_id INT;
  v_station2_id INT;
  v_station3_id INT;
  v_station4_id INT;
  v_main_product_id INT;
  v_main_variant_id INT;
  v_bev_product_id INT;
  v_bev_variant_id INT;
  v_app_product_id INT;
  v_app_variant_id INT;
  v_des_product_id INT;
  v_des_variant_id INT;
  v_order_id INT;
  v_order_ids INT[] := ARRAY[]::INT[];
BEGIN
  v_merchant_id := NULLIF(current_setting('x7.merchant_id', true), '')::INT;
  IF v_merchant_id IS NULL THEN
    RAISE EXCEPTION 'Merchant ID is not set. Set x7.merchant_id before running this script.';
  END IF;

  -- Resolve stations for this merchant
  SELECT id INTO v_station1_id
  FROM kitchen_station
  WHERE merchant_id = v_merchant_id AND status = 'active'
  ORDER BY
    CASE WHEN name = 'Hot Line' THEN 0 WHEN station_type = 'HOT' THEN 1 ELSE 2 END,
    display_order ASC,
    id ASC
  LIMIT 1;

  IF v_station1_id IS NULL THEN
    RAISE EXCEPTION 'No active kitchen stations found for merchant %. Run npm run seed:demo first.', v_merchant_id;
  END IF;

  SELECT id INTO v_station2_id
  FROM kitchen_station
  WHERE merchant_id = v_merchant_id AND status = 'active' AND id <> v_station1_id
  ORDER BY
    CASE WHEN name = 'Cold/Grill' THEN 0 WHEN station_type = 'COLD' THEN 1 ELSE 2 END,
    display_order ASC,
    id ASC
  LIMIT 1;
  v_station2_id := COALESCE(v_station2_id, v_station1_id);

  SELECT id INTO v_station3_id
  FROM kitchen_station
  WHERE merchant_id = v_merchant_id AND status = 'active' AND id NOT IN (v_station1_id, v_station2_id)
  ORDER BY
    CASE WHEN name = 'Bar' THEN 0 WHEN station_type = 'BAR' THEN 1 ELSE 2 END,
    display_order ASC,
    id ASC
  LIMIT 1;
  v_station3_id := COALESCE(v_station3_id, v_station2_id);

  SELECT id INTO v_station4_id
  FROM kitchen_station
  WHERE merchant_id = v_merchant_id AND status = 'active' AND id NOT IN (v_station1_id, v_station2_id, v_station3_id)
  ORDER BY
    CASE WHEN name = 'Dessert' THEN 0 WHEN station_type = 'DESSERT' THEN 1 ELSE 2 END,
    display_order ASC,
    id ASC
  LIMIT 1;
  v_station4_id := COALESCE(v_station4_id, v_station3_id);

  -- Resolve products & optional first active variants for this merchant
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

  SELECT p.id INTO v_app_product_id
  FROM product p
  LEFT JOIN category c ON c.id = p."categoryId"
  WHERE p."merchantId" = v_merchant_id
    AND COALESCE(p."isActive", true) = true
    AND (
      p.name = 'Tacos al Pastor'
      OR LOWER(COALESCE(c.name, '')) LIKE '%appetizer%'
      OR LOWER(COALESCE(c.name, '')) LIKE '%starter%'
    )
  ORDER BY (p.name = 'Tacos al Pastor') DESC, p.id ASC
  LIMIT 1;

  IF v_app_product_id IS NULL THEN
    RAISE EXCEPTION 'Missing appetizer product for merchant %. Run npm run seed:demo first.', v_merchant_id;
  END IF;

  SELECT v.id INTO v_app_variant_id
  FROM variant v
  WHERE v."productId" = v_app_product_id AND COALESCE(v."isActive", true) = true
  ORDER BY v.id ASC
  LIMIT 1;

  SELECT p.id INTO v_des_product_id
  FROM product p
  LEFT JOIN category c ON c.id = p."categoryId"
  WHERE p."merchantId" = v_merchant_id
    AND COALESCE(p."isActive", true) = true
    AND (
      p.name = 'Croissant de Mantequilla'
      OR LOWER(COALESCE(c.name, '')) LIKE '%dessert%'
    )
  ORDER BY (p.name = 'Croissant de Mantequilla') DESC, p.id ASC
  LIMIT 1;

  IF v_des_product_id IS NULL THEN
    RAISE EXCEPTION 'Missing dessert product for merchant %. Run npm run seed:demo first.', v_merchant_id;
  END IF;

  SELECT v.id INTO v_des_variant_id
  FROM variant v
  WHERE v."productId" = v_des_product_id AND COALESCE(v."isActive", true) = true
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

  -- Create 2 orders per station for this merchant
  WITH inserted AS (
    INSERT INTO kitchen_order (merchant_id, station_id, priority, business_status, status, notes, started_at, created_at, updated_at)
    VALUES
      (v_merchant_id, v_station1_id, 0, 'pending', 'active', 'Table 1 • Station #KST-1 (AUTO)', null, now() - interval '8 minutes', now()),
      (v_merchant_id, v_station1_id, 1, 'pending', 'active', 'Table 2 • Station #KST-1 (AUTO)', null, now() - interval '7 minutes', now()),
      (v_merchant_id, v_station2_id, 0, 'pending', 'active', 'Table 3 • Station #KST-3 (MANUAL)', null, now() - interval '6 minutes', now()),
      (v_merchant_id, v_station2_id, 2, 'pending', 'active', 'Table 4 • Station #KST-3 (MANUAL)', null, now() - interval '5 minutes', now()),
      (v_merchant_id, v_station3_id, 0, 'pending', 'active', 'Table 5 • Station #KST-4 (SUMMARY)', null, now() - interval '4 minutes', now()),
      (v_merchant_id, v_station3_id, 3, 'pending', 'active', 'Table 6 • Station #KST-4 (SUMMARY)', null, now() - interval '3 minutes', now()),
      (v_merchant_id, v_station4_id, 0, 'pending', 'active', 'Table 7 • Station #KST-5 (GRID)', null, now() - interval '2 minutes', now()),
      (v_merchant_id, v_station4_id, 1, 'pending', 'active', 'Table 8 • Station #KST-5 (GRID)', null, now() - interval '1 minute', now())
    RETURNING id
  )
  SELECT ARRAY_AGG(id ORDER BY id) INTO v_order_ids FROM inserted;

  -- Insert the 4 multi-course items for each of the 8 orders
  FOREACH v_order_id IN ARRAY v_order_ids LOOP
    -- Main: 2x Smash Burger Doble
    INSERT INTO kitchen_order_item (
      kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
      course, preparation_status, hold_until, status, notes, created_at, updated_at
    ) VALUES (
      v_order_id, v_main_product_id, v_main_variant_id, 2, 0,
      'main_course', 'held', now() + interval '10 minutes', 'active', 'Medium rare, extra pickles', now(), now()
    );

    -- Beverage: 3x Iced Latte
    INSERT INTO kitchen_order_item (
      kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
      course, preparation_status, status, notes, created_at, updated_at
    ) VALUES (
      v_order_id, v_bev_product_id, v_bev_variant_id, 3, 0,
      'beverage', 'pending', 'active', 'Less ice, oat milk', now(), now()
    );

    -- Appetizer: 2x Tacos al Pastor
    INSERT INTO kitchen_order_item (
      kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
      course, preparation_status, status, notes, created_at, updated_at
    ) VALUES (
      v_order_id, v_app_product_id, v_app_variant_id, 2, 0,
      'appetizer', 'pending', 'active', 'No cilantro, lime on side', now(), now()
    );

    -- Dessert: 1x Croissant de Mantequilla
    INSERT INTO kitchen_order_item (
      kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
      course, preparation_status, hold_until, status, notes, created_at, updated_at
    ) VALUES (
      v_order_id, v_des_product_id, v_des_variant_id, 1, 0,
      'dessert', 'held', now() + interval '20 minutes', 'active', 'Warm and crispy', now(), now()
    );
  END LOOP;
END $$;
