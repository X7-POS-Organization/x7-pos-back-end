-- Merchant-scoped KDS allergy & modifier test seed (3 orders).
-- Expects transaction-local setting: SELECT set_config('x7.merchant_id', $1::text, true);

DO $$
DECLARE
  v_merchant_id INT;
  v_hot_station_id INT;
  v_main_product_id INT;
  v_main_variant_id INT;
  v_bev_product_id INT;
  v_bev_variant_id INT;
  v_app_product_id INT;
  v_app_variant_id INT;
  v_des_product_id INT;
  v_des_variant_id INT;
  v_order1_id INT;
  v_order2_id INT;
  v_order3_id INT;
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

  -- ====================================================================
  -- ORDER 1: Peanut & Dairy Allergies (Table 4)
  -- ====================================================================
  INSERT INTO kitchen_order (merchant_id, station_id, priority, business_status, status, notes, started_at, created_at, updated_at)
  VALUES (v_merchant_id, v_hot_station_id, 2, 'pending', 'active', 'Table 4', null, now() - interval '4 minutes', now())
  RETURNING id INTO v_order1_id;

  -- Item 1: Smash Burger Doble with peanut allergy + modifiers
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, hold_until, status, notes, created_at, updated_at
  ) VALUES (
    v_order1_id, v_main_product_id, v_main_variant_id, 1, 0,
    'main_course', 'held', now() + interval '10 minutes', 'active', 'Allergy: Peanuts, Gluten-Free Bun, No Onions, Extra Cheese', now() - interval '4 minutes', now()
  );

  -- Item 2: Iced Latte with dairy allergy
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, status, notes, created_at, updated_at
  ) VALUES (
    v_order1_id, v_bev_product_id, v_bev_variant_id, 1, 0,
    'beverage', 'pending', 'active', 'Allergy: Dairy, Sub Oat Milk, No Whipped Cream, Extra Vanilla Syrup', now() - interval '4 minutes', now()
  );

  -- ====================================================================
  -- ORDER 2: Critical Dietary Restrictions (Celiac & Vegan) (Table 7)
  -- ====================================================================
  INSERT INTO kitchen_order (merchant_id, station_id, priority, business_status, status, notes, started_at, created_at, updated_at)
  VALUES (v_merchant_id, v_hot_station_id, 1, 'pending', 'active', 'Table 7', null, now() - interval '2 minutes', now())
  RETURNING id INTO v_order2_id;

  -- Item 1: Appetizer with celiac allergy
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, status, notes, created_at, updated_at
  ) VALUES (
    v_order2_id, v_app_product_id, v_app_variant_id, 2, 0,
    'appetizer', 'pending', 'active', 'Allergy: Celiac, 100% Gluten-Free Corn Tortillas, No Onions, No Cilantro, Extra Lime, Extra Salsa', now() - interval '2 minutes', now()
  );

  -- Item 2: Dessert (starts HELD with hold_until +20m)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, hold_until, status, notes, created_at, updated_at
  ) VALUES (
    v_order2_id, v_des_product_id, v_des_variant_id, 1, 0,
    'dessert', 'held', now() + interval '20 minutes', 'active', 'Vegan, No Butter Glaze, No Sugar, Extra Warm', now() - interval '2 minutes', now()
  );

  -- ====================================================================
  -- ORDER 3: Standard Mixed Modifiers (Removals / Additions) (Table 12)
  -- ====================================================================
  INSERT INTO kitchen_order (merchant_id, station_id, priority, business_status, status, notes, started_at, created_at, updated_at)
  VALUES (v_merchant_id, v_hot_station_id, 0, 'pending', 'active', 'Table 12 • Standard Line Order', null, now() - interval '1 minute', now())
  RETURNING id INTO v_order3_id;

  -- Item 1: Main Course (starts HELD with hold_until +10m)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, hold_until, status, notes, created_at, updated_at
  ) VALUES (
    v_order3_id, v_main_product_id, v_main_variant_id, 2, 0,
    'main_course', 'held', now() + interval '10 minutes', 'active', 'No Onions, No Pickles, No Mayo, Extra Bacon, Extra Cheese, Well Done', now() - interval '1 minute', now()
  );

  -- Item 2: Beverage (starts PENDING)
  INSERT INTO kitchen_order_item (
    kitchen_order_id, product_id, variant_id, quantity, prepared_quantity,
    course, preparation_status, status, notes, created_at, updated_at
  ) VALUES (
    v_order3_id, v_bev_product_id, v_bev_variant_id, 1, 0,
    'beverage', 'pending', 'active', 'No Sugar, Extra Ice', now() - interval '1 minute', now()
  );

  RAISE NOTICE '3 Allergy and Modifier test orders successfully seeded for merchant %!', v_merchant_id;
END $$;
