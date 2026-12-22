import { DataSource, EntityManager } from 'typeorm';
import { Merchant } from '../../platform-saas/merchants/entities/merchant.entity';
import { Category } from '../../inventory/products-inventory/category/entities/category.entity';
import { Product } from '../../inventory/products-inventory/products/entities/product.entity';
import { Variant } from '../../inventory/products-inventory/variants/entities/variant.entity';
import { Modifier } from '../../inventory/products-inventory/modifiers/entities/modifier.entity';
import { KitchenStation } from '../../restaurant-operations/kitchen-display-system/kitchen-station/entities/kitchen-station.entity';
import { KitchenStationType } from '../../restaurant-operations/kitchen-display-system/kitchen-station/constants/kitchen-station-type.enum';
import { KitchenDisplayMode } from '../../restaurant-operations/kitchen-display-system/kitchen-station/constants/kitchen-display-mode.enum';
import { KitchenStationStatus } from '../../restaurant-operations/kitchen-display-system/kitchen-station/constants/kitchen-station-status.enum';
import { KitchenDisplayDevice } from '../../restaurant-operations/kitchen-display-system/kitchen-display-device/entities/kitchen-display-device.entity';
import { KitchenDisplayDeviceStatus } from '../../restaurant-operations/kitchen-display-system/kitchen-display-device/constants/kitchen-display-device-status.enum';
import { FloorPlan } from '../../restaurant-operations/dining-system/floor-plan/entity/floor-plan.entity';
import { FloorZone } from '../../restaurant-operations/dining-system/floor-zone/entity/floor-zone.entity';
import { Table } from '../../restaurant-operations/dining-system/tables/entities/table.entity';
import { TableStatus } from '../../restaurant-operations/dining-system/constants/table-status.enum';
import { OnlineStore } from '../../commerce/online-ordering-system/online-stores/entities/online-store.entity';
import { OnlineStoreStatus } from '../../commerce/online-ordering-system/online-stores/constants/online-store-status.enum';
import { OnlineMenu } from '../../commerce/online-ordering-system/online-menu/entities/online-menu.entity';
import { OnlineMenuCategory } from '../../commerce/online-ordering-system/online-menu-category/entities/online-menu-category.entity';
import { OnlineMenuCategoryStatus } from '../../commerce/online-ordering-system/online-menu-category/constants/online-menu-category-status.enum';
import { OnlineMenuItem } from '../../commerce/online-ordering-system/online-menu-item/entities/online-menu-item.entity';
import { OnlineMenuItemStatus } from '../../commerce/online-ordering-system/online-menu-item/constants/online-menu-item-status.enum';
import { QRMenu } from '../../commerce/qr-code/qr-menu/entity/qr-menu.entity';
import { QRLocation } from '../../commerce/qr-code/qr-location/entity/qr-location.entity';
import { QRMenuType } from '../../commerce/qr-code/constants/qr-menu-type.enum';

interface DemoProductSpec {
  categoryName: string;
  name: string;
  skuCode: string;
  basePrice: number;
  stock: number;
  variants: Array<{ name: string; price: number; skuSuffix: string }>;
  modifiers?: Array<{ name: string; priceDelta: number }>;
}

interface DemoStationSpec {
  name: string;
  stationType: KitchenStationType;
  displayMode: KitchenDisplayMode;
  displayOrder: number;
  stationNumber: number;
  printerName: string;
}

interface DemoTableSpec {
  number: string;
  capacity: number;
  zoneName: string;
  shape: string;
  posX: number;
  posY: number;
}

const DEMO_CATEGORIES = [
  'Appetizers',
  'Main Courses',
  'Beverages',
  'Desserts',
] as const;

const DEMO_PRODUCTS: DemoProductSpec[] = [
  {
    categoryName: 'Appetizers',
    name: 'Tacos al Pastor',
    skuCode: 'APP-001',
    basePrice: 11.5,
    stock: 40,
    variants: [
      { name: 'Regular (3 pcs)', price: 11.5, skuSuffix: 'REG' },
      { name: 'Large (5 pcs)', price: 16.5, skuSuffix: 'LRG' },
    ],
    modifiers: [
      { name: 'Extra Lime', priceDelta: 0.5 },
      { name: 'No Cilantro', priceDelta: 0.0 },
    ],
  },
  {
    categoryName: 'Appetizers',
    name: 'Crispy Calamari',
    skuCode: 'APP-002',
    basePrice: 12.0,
    stock: 30,
    variants: [{ name: 'Standard', price: 12.0, skuSuffix: 'STD' }],
  },
  {
    categoryName: 'Appetizers',
    name: 'Loaded Nachos',
    skuCode: 'APP-003',
    basePrice: 10.5,
    stock: 35,
    variants: [
      { name: 'Regular', price: 10.5, skuSuffix: 'REG' },
      { name: 'Shareable', price: 15.0, skuSuffix: 'SHR' },
    ],
    modifiers: [{ name: 'Extra Cheese', priceDelta: 1.5 }],
  },
  {
    categoryName: 'Main Courses',
    name: 'Smash Burger Doble',
    skuCode: 'MAIN-001',
    basePrice: 14.9,
    stock: 50,
    variants: [
      { name: 'Classic Double', price: 14.9, skuSuffix: 'CLS' },
      { name: 'Combo with Fries', price: 18.5, skuSuffix: 'CMB' },
    ],
    modifiers: [
      { name: 'Extra Cheese', priceDelta: 1.5 },
      { name: 'No Onions', priceDelta: 0.0 },
      { name: 'Extra Bacon', priceDelta: 2.25 },
    ],
  },
  {
    categoryName: 'Main Courses',
    name: 'Grilled Salmon',
    skuCode: 'MAIN-002',
    basePrice: 21.0,
    stock: 25,
    variants: [{ name: 'Regular', price: 21.0, skuSuffix: 'REG' }],
  },
  {
    categoryName: 'Main Courses',
    name: 'Margherita Pizza',
    skuCode: 'MAIN-003',
    basePrice: 15.5,
    stock: 40,
    variants: [
      { name: 'Medium 12"', price: 15.5, skuSuffix: 'MED' },
      { name: 'Large 16"', price: 20.0, skuSuffix: 'LRG' },
    ],
    modifiers: [{ name: 'Extra Cheese', priceDelta: 2.0 }],
  },
  {
    categoryName: 'Beverages',
    name: 'Iced Latte',
    skuCode: 'BEV-001',
    basePrice: 5.5,
    stock: 100,
    variants: [
      { name: 'Regular 12oz', price: 5.5, skuSuffix: 'REG' },
      { name: 'Large 16oz', price: 6.75, skuSuffix: 'LRG' },
    ],
    modifiers: [
      { name: 'Oat Milk', priceDelta: 0.9 },
      { name: 'Extra Shot Espresso', priceDelta: 1.25 },
    ],
  },
  {
    categoryName: 'Beverages',
    name: 'Fresh Lemonade',
    skuCode: 'BEV-002',
    basePrice: 4.25,
    stock: 80,
    variants: [
      { name: 'Regular', price: 4.25, skuSuffix: 'REG' },
      { name: 'Pitcher', price: 12.0, skuSuffix: 'PTC' },
    ],
  },
  {
    categoryName: 'Desserts',
    name: 'Croissant de Mantequilla',
    skuCode: 'DES-001',
    basePrice: 4.9,
    stock: 45,
    variants: [
      { name: 'Warm Single', price: 4.9, skuSuffix: 'SGL' },
      { name: 'Duo Box', price: 9.0, skuSuffix: 'DUO' },
    ],
  },
  {
    categoryName: 'Desserts',
    name: 'Chocolate Lava Cake',
    skuCode: 'DES-002',
    basePrice: 8.5,
    stock: 30,
    variants: [
      { name: 'Single', price: 8.5, skuSuffix: 'SGL' },
      { name: 'With Vanilla Ice Cream', price: 10.5, skuSuffix: 'ICE' },
    ],
  },
];

const DEMO_STATIONS: DemoStationSpec[] = [
  {
    name: 'Hot Line',
    stationType: KitchenStationType.HOT,
    displayMode: KitchenDisplayMode.AUTO,
    displayOrder: 1,
    stationNumber: 1,
    printerName: 'Hot Line Printer',
  },
  {
    name: 'Cold/Grill',
    stationType: KitchenStationType.COLD,
    displayMode: KitchenDisplayMode.MANUAL,
    displayOrder: 2,
    stationNumber: 2,
    printerName: 'Cold & Grill Printer',
  },
  {
    name: 'Bar',
    stationType: KitchenStationType.BAR,
    displayMode: KitchenDisplayMode.SUMMARY,
    displayOrder: 3,
    stationNumber: 3,
    printerName: 'Bar Printer',
  },
  {
    name: 'Dessert',
    stationType: KitchenStationType.DESSERT,
    displayMode: KitchenDisplayMode.GRID,
    displayOrder: 4,
    stationNumber: 4,
    printerName: 'Dessert Printer',
  },
];

const DEMO_TABLES: DemoTableSpec[] = [
  {
    number: 'T1',
    capacity: 2,
    zoneName: 'Main Dining',
    shape: 'Square',
    posX: 100,
    posY: 100,
  },
  {
    number: 'T2',
    capacity: 4,
    zoneName: 'Main Dining',
    shape: 'Rectangle',
    posX: 280,
    posY: 100,
  },
  {
    number: 'T3',
    capacity: 4,
    zoneName: 'Main Dining',
    shape: 'Rectangle',
    posX: 460,
    posY: 100,
  },
  {
    number: 'T4',
    capacity: 6,
    zoneName: 'Main Dining',
    shape: 'Rectangle',
    posX: 640,
    posY: 100,
  },
  {
    number: 'T5',
    capacity: 2,
    zoneName: 'Terrace',
    shape: 'Circle',
    posX: 100,
    posY: 360,
  },
  {
    number: 'T6',
    capacity: 4,
    zoneName: 'Terrace',
    shape: 'Circle',
    posX: 280,
    posY: 360,
  },
  {
    number: 'T7',
    capacity: 4,
    zoneName: 'Terrace',
    shape: 'Square',
    posX: 460,
    posY: 360,
  },
  {
    number: 'T8',
    capacity: 6,
    zoneName: 'Terrace',
    shape: 'Rectangle',
    posX: 640,
    posY: 360,
  },
];

function buildSubdomain(merchantName: string, merchantId: number): string {
  const slug = merchantName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const base = slug.length > 0 ? slug : 'store';
  return `${base}-${merchantId}`;
}

async function seedMerchantOperations(
  manager: EntityManager,
  merchant: Merchant,
): Promise<boolean> {
  const existingStations = await manager.count(KitchenStation, {
    where: { merchant_id: merchant.id },
  });
  const existingProducts = await manager.count(Product, {
    where: { merchantId: merchant.id },
  });

  if (existingStations > 0 || existingProducts > 0) {
    console.log(
      `[demo] Merchant #${merchant.id} (${merchant.name}): skipped (already has ${existingStations} stations, ${existingProducts} products).`,
    );
    return false;
  }

  // 1. Categories
  const categoryRepo = manager.getRepository(Category);
  const categoryByName = new Map<string, Category>();
  const savedCategories: Category[] = [];
  for (const name of DEMO_CATEGORIES) {
    const saved = await categoryRepo.save(
      categoryRepo.create({
        name,
        merchantId: merchant.id,
        parentId: null,
        isActive: true,
      }),
    );
    categoryByName.set(name, saved);
    savedCategories.push(saved);
  }

  // 2. Products, Variants, Modifiers
  const productRepo = manager.getRepository(Product);
  const variantRepo = manager.getRepository(Variant);
  const modifierRepo = manager.getRepository(Modifier);

  const savedProducts: Product[] = [];
  let variantsCount = 0;
  let modifiersCount = 0;

  for (const spec of DEMO_PRODUCTS) {
    const category = categoryByName.get(spec.categoryName);
    const savedProduct = await productRepo.save(
      productRepo.create({
        name: spec.name,
        sku: `M${merchant.id}-${spec.skuCode}`,
        basePrice: spec.basePrice,
        merchantId: merchant.id,
        categoryId: category?.id ?? null,
        isActive: true,
        stock: spec.stock,
      }),
    );
    savedProducts.push(savedProduct);

    for (const vSpec of spec.variants) {
      await variantRepo.save(
        variantRepo.create({
          name: vSpec.name,
          price: vSpec.price,
          sku: `M${merchant.id}-${spec.skuCode}-${vSpec.skuSuffix}`,
          productId: savedProduct.id,
          isActive: true,
        }),
      );
      variantsCount++;
    }

    for (const mSpec of spec.modifiers ?? []) {
      await modifierRepo.save(
        modifierRepo.create({
          name: mSpec.name,
          priceDelta: mSpec.priceDelta,
          productId: savedProduct.id,
          parentId: null,
          isActive: true,
        }),
      );
      modifiersCount++;
    }
  }

  // 3. Kitchen Stations and Kitchen Display Devices
  const stationRepo = manager.getRepository(KitchenStation);
  const deviceRepo = manager.getRepository(KitchenDisplayDevice);
  const syncTimestamp = new Date();
  const merchantOctet = (merchant.id % 200) + 1;

  for (const sSpec of DEMO_STATIONS) {
    const savedStation = await stationRepo.save(
      stationRepo.create({
        merchant_id: merchant.id,
        name: sSpec.name,
        station_type: sSpec.stationType,
        display_mode: sSpec.displayMode,
        display_order: sSpec.displayOrder,
        station_number: sSpec.stationNumber,
        printer_name: sSpec.printerName,
        backup_station_id: null,
        max_active_tickets_capacity: 15,
        auto_reroute_on_offline: true,
        auto_reroute_on_capacity: true,
        fallback_action: 'BACKUP_STATION',
        is_active: true,
        status: KitchenStationStatus.ACTIVE,
      }),
    );

    await deviceRepo.save(
      deviceRepo.create({
        merchant_id: merchant.id,
        station_id: savedStation.id,
        name: `${sSpec.name} KDS Display`,
        device_identifier: `kds-m${merchant.id}-st${sSpec.stationNumber}`,
        ip_address: `192.168.${merchantOctet}.${100 + sSpec.stationNumber}`,
        is_online: true,
        last_sync: syncTimestamp,
        status: KitchenDisplayDeviceStatus.ACTIVE,
      }),
    );
  }

  // 4. Floor Plan, Floor Zones, Tables
  const floorPlanRepo = manager.getRepository(FloorPlan);
  const floorZoneRepo = manager.getRepository(FloorZone);
  const tableRepo = manager.getRepository(Table);
  const merchantRef = { id: merchant.id } as Merchant;

  const savedFloorPlan = await floorPlanRepo.save(
    floorPlanRepo.create({
      merchant: merchantRef,
      name: 'Main Floor',
      width: 1000,
      height: 700,
      outline: null,
      status: 'active',
    }),
  );

  const mainDiningZone = await floorZoneRepo.save(
    floorZoneRepo.create({
      merchant: merchantRef,
      floorPlan: savedFloorPlan,
      name: 'Main Dining',
      color: '#3B82F6',
      area: null,
      status: 'active',
    }),
  );

  const terraceZone = await floorZoneRepo.save(
    floorZoneRepo.create({
      merchant: merchantRef,
      floorPlan: savedFloorPlan,
      name: 'Terrace',
      color: '#10B981',
      area: null,
      status: 'active',
    }),
  );

  const zoneByName = new Map<string, FloorZone>([
    [mainDiningZone.name, mainDiningZone],
    [terraceZone.name, terraceZone],
  ]);

  const savedTables: Table[] = [];
  for (const tSpec of DEMO_TABLES) {
    const zone = zoneByName.get(tSpec.zoneName) ?? mainDiningZone;
    const savedTable = await tableRepo.save(
      tableRepo.create({
        merchant_id: merchant.id,
        merchant: merchantRef,
        floorPlan: savedFloorPlan,
        floorZone: zone,
        number: tSpec.number,
        capacity: tSpec.capacity,
        status: TableStatus.AVAILABLE,
        tableStatus: TableStatus.AVAILABLE,
        location: tSpec.zoneName,
        rotation: 0,
        shape: tSpec.shape,
        width: null,
        height: null,
        pos_x: tSpec.posX,
        pos_y: tSpec.posY,
      }),
    );
    savedTables.push(savedTable);
  }

  // 5. Online Store, Online Menu, Online Menu Categories, Online Menu Items
  const onlineStoreRepo = manager.getRepository(OnlineStore);
  const onlineMenuRepo = manager.getRepository(OnlineMenu);
  const onlineMenuCategoryRepo = manager.getRepository(OnlineMenuCategory);
  const onlineMenuItemRepo = manager.getRepository(OnlineMenuItem);

  const subdomain = buildSubdomain(merchant.name, merchant.id);
  const savedStore = await onlineStoreRepo.save(
    onlineStoreRepo.create({
      merchant_id: merchant.id,
      subdomain,
      is_active: true,
      theme: 'default',
      currency: 'USD',
      timezone: merchant.timezone || 'UTC',
      status: OnlineStoreStatus.ACTIVE,
    }),
  );

  const savedMenu = await onlineMenuRepo.save(
    onlineMenuRepo.create({
      store_id: savedStore.id,
      name: 'Main Online Menu',
      description:
        'Full selection of appetizers, main courses, beverages, and desserts.',
      is_active: true,
    }),
  );

  for (let i = 0; i < savedCategories.length; i++) {
    await onlineMenuCategoryRepo.save(
      onlineMenuCategoryRepo.create({
        menu_id: savedMenu.id,
        category_id: savedCategories[i].id,
        display_order: i + 1,
        status: OnlineMenuCategoryStatus.ACTIVE,
      }),
    );
  }

  for (let i = 0; i < savedProducts.length; i++) {
    await onlineMenuItemRepo.save(
      onlineMenuItemRepo.create({
        menu_id: savedMenu.id,
        product_id: savedProducts[i].id,
        variant_id: null,
        is_available: true,
        price_override: null,
        display_order: i + 1,
        status: OnlineMenuItemStatus.ACTIVE,
      }),
    );
  }

  // 6. QR Menu and QR Location
  const qrMenuRepo = manager.getRepository(QRMenu);
  const qrLocationRepo = manager.getRepository(QRLocation);

  const savedQrMenu = await qrMenuRepo.save(
    qrMenuRepo.create({
      merchant: merchantRef,
      name: 'Table QR Menu',
      description: 'Scan to browse our menu and place orders from your table.',
      status: 'active',
      design_theme: 'modern',
      qr_type: QRMenuType.TABLE,
    }),
  );

  await qrLocationRepo.save(
    qrLocationRepo.create({
      merchant: merchantRef,
      qrMenu: savedQrMenu,
      table: savedTables[0],
      name: 'Table T1 QR Stand',
      qr_code_url: `https://${subdomain}.x7pos.demo/qr/t1`,
      qr_code_image: `https://${subdomain}.x7pos.demo/qr/t1.png`,
      location_type: QRMenuType.TABLE,
      status: 'active',
    }),
  );

  console.log(
    `[demo] Merchant #${merchant.id} (${merchant.name}): created ${savedCategories.length} categories, ${savedProducts.length} products, ${variantsCount} variants, ${modifiersCount} modifiers, ${DEMO_STATIONS.length} stations/devices, 1 floor plan, 2 zones, ${savedTables.length} tables, 1 online store (${subdomain}), 1 QR menu/location.`,
  );
  return true;
}

/**
 * Seeds operational demo data (catalog, KDS stations/devices, floor plan/tables,
 * online store/menu, and QR menu/location) for every merchant that does not yet
 * have kitchen stations or products. Runs one transaction per merchant and is
 * safe to re-run (idempotent).
 */
export async function seedDemoOperations(
  dataSource: DataSource,
): Promise<void> {
  const merchants = await dataSource.getRepository(Merchant).find({
    select: ['id', 'name', 'timezone'],
    order: { id: 'ASC' },
  });

  if (merchants.length === 0) {
    console.log('[demo] No merchants found; nothing to seed.');
    return;
  }

  let createdCount = 0;
  let skippedCount = 0;

  for (const merchant of merchants) {
    const created = await dataSource.transaction((manager) =>
      seedMerchantOperations(manager, merchant),
    );
    if (created) {
      createdCount++;
    } else {
      skippedCount++;
    }
  }

  console.log(
    `[demo] Summary: ${createdCount} merchant(s) seeded, ${skippedCount} skipped (total: ${merchants.length}).`,
  );
}
