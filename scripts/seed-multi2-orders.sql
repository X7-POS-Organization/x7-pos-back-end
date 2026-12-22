-- Merchant-scoped KDS multi-course test seed (2 orders with 4 courses each).
-- Expects transaction-local setting: SELECT set_config('x7.merchant_id', $1::text, true);

DO $$
DECLARE
  v_merchant_id INT;
  v_hot_station_id INT;
  v_app_product_id INT;
  v_app_variant_id INT;
  v_bev_product_id INT;
  v_bev_variant_id INT;
  v_main_product_id INT;
  v_main_variant_id INT;
  v_des_product_id INT;
  v_des_variant_id INT;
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

  -- Resolve products & optional variants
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

  -- ==========================================
  -- ORDER 1: Multi-Course (Table 1 • Station 1)
  -- ==========================================
  INSERT INTO kitchen_order (merchant_id, station_id, priority, business_status, status, notes, started_at, created_at, updated_at)
  VALUES (v_merchant_id, v_hot_station_id, 0, 'pending', 'active', 'Table 1 • Station #KST-1 (Multi-Course 1)', null, now() - interval '5 minutes', now())
  RETURNING id INTO v_order1_id;

  -- 1x Appetizer (pending)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, status, notes, created_at, updated_at
  ) VALUES (
    v_order1_id, v_app_product_id, v_app_variant_id, 1, 0,
    'appetizer', 'pending', 'active', 'No cilantro, extra lime', now() - interval '5 minutes', now()
  );

  -- 1x Beverage (pending)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, status, notes, created_at, updated_at
  ) VALUES (
    v_order1_id, v_bev_product_id, v_bev_variant_id, 1, 0,
    'beverage', 'pending', 'active', 'Extra shot espresso, oat milk', now() - interval '5 minutes', now()
  );

  -- 1x Main Course (held, hold_until +10m)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, hold_until, status, notes, created_at, updated_at
  ) VALUES (
    v_order1_id, v_main_product_id, v_main_variant_id, 1, 0,
    'main_course', 'held', now() + interval '10 minutes', 'active', 'Medium rare, extra cheese', now() - interval '5 minutes', now()
  );

  -- 1x Dessert (held, hold_until +20m)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, hold_until, status, notes, created_at, updated_at
  ) VALUES (
    v_order1_id, v_des_product_id, v_des_variant_id, 1, 0,
    'dessert', 'held', now() + interval '20 minutes', 'active', 'Warm and crispy', now() - interval '5 minutes', now()
  );

  -- ==========================================
  -- ORDER 2: Multi-Course (Table 2 • Station 1)
  -- ==========================================
  INSERT INTO kitchen_order (merchant_id, station_id, priority, business_status, status, notes, started_at, created_at, updated_at)
  VALUES (v_merchant_id, v_hot_station_id, 1, 'pending', 'active', 'Table 2 • Station #KST-1 (Multi-Course 2)', null, now() - interval '2 minutes', now())
  RETURNING id INTO v_order2_id;

  -- 2x Appetizer (pending)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, status, notes, created_at, updated_at
  ) VALUES (
    v_order2_id, v_app_product_id, v_app_variant_id, 2, 0,
    'appetizer', 'pending', 'active', 'Spicy salsa on the side', now() - interval '2 minutes', now()
  );

  -- 2x Beverage (pending)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, status, notes, created_at, updated_at
  ) VALUES (
    v_order2_id, v_bev_product_id, v_bev_variant_id, 2, 0,
    'beverage', 'pending', 'active', 'Almond milk, less sweet', now() - interval '2 minutes', now()
  );

  -- 2x Main Course (held, hold_until +12m)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, hold_until, status, notes, created_at, updated_at
  ) VALUES (
    v_order2_id, v_main_product_id, v_main_variant_id, 2, 0,
    'main_course', 'held', now() + interval '12 minutes', 'active', 'Well done, add crispy bacon', now() - interval '2 minutes', now()
  );

  -- 1x Dessert (held, hold_until +22m)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, hold_until, status, notes, created_at, updated_at
  ) VALUES (
    v_order2_id, v_des_product_id, v_des_variant_id, 1, 0,
    'dessert', 'held', now() + interval '22 minutes', 'active', 'Extra powdered sugar, toasted', now() - interval '2 minutes', now()
  );
END $$;
