import { DataSource, EntityManager } from 'typeorm';
import { Merchant } from '../../platform-saas/merchants/entities/merchant.entity';
import { User } from '../../platform-saas/users/entities/user.entity';
import { Collaborator } from '../../finance-hr/hr/collaborators/entities/collaborator.entity';
import { CollaboratorStatus } from '../../finance-hr/hr/collaborators/constants/collaborator-status.enum';
import { ShiftRole as CollaboratorShiftRole } from '../../finance-hr/hr/collaborators/constants/shift-role.enum';
import { Table } from '../../restaurant-operations/dining-system/tables/entities/table.entity';
import { Shift } from '../../restaurant-operations/shift/shifts/entities/shift.entity';
import { ShiftRole } from '../../restaurant-operations/shift/shifts/constants/shift-role.enum';
import { ShiftStatus } from '../../restaurant-operations/shift/shifts/constants/shift-status.enum';
import { CashDrawer } from '../../restaurant-operations/cashdrawer/cash-drawers/entities/cash-drawer.entity';
import { CashDrawerStatus } from '../../restaurant-operations/cashdrawer/cash-drawers/constants/cash-drawer-status.enum';
import { CashTransaction } from '../../restaurant-operations/cashdrawer/cash-transactions/entities/cash-transaction.entity';
import { CashTransactionType } from '../../restaurant-operations/cashdrawer/cash-transactions/constants/cash-transaction-type.enum';
import { CashTransactionStatus } from '../../restaurant-operations/cashdrawer/cash-transactions/constants/cash-transaction-status.enum';
import { Order } from '../../restaurant-operations/pos/orders/entities/order.entity';
import { OrderType } from '../../restaurant-operations/pos/orders/constants/order-type.enum';
import { OrderBusinessStatus } from '../../restaurant-operations/pos/orders/constants/order-business-status.enum';
import { OrderStatus } from '../../restaurant-operations/pos/orders/constants/order-status.enum';
import { OrderSource } from '../../restaurant-operations/pos/orders/constants/order-source.enum';
import { DeliveryStatus } from '../../restaurant-operations/pos/orders/constants/delivery-status.enum';
import { KitchenStatus } from '../../restaurant-operations/pos/orders/constants/kitchen-status.enum';
import { LoyaltyProgram } from '../../growth/loyalty/loyalty-programs/entities/loyalty-program.entity';
import { LoyaltyCustomer } from '../../growth/loyalty/loyalty-customer/entities/loyalty-customer.entity';
import { LoyaltyReward } from '../../growth/loyalty/loyalty-reward/entities/loyalty-reward.entity';
import { LoyaltyPointTransaction } from '../../growth/loyalty/loyalty-points-transaction/entities/loyalty-points-transaction.entity';
import { LoyaltyPointsSource } from '../../growth/loyalty/loyalty-points-transaction/constants/loyalty-points-source.enum';
import { LoyaltyPointsLock } from '../../growth/loyalty/loyalty-points-redemption/entities/loyalty-points-lock.entity';
import { LoyaltyPointsLockStatus } from '../../growth/loyalty/loyalty-points-redemption/constants/loyalty-points-lock-status.enum';
import { LoyaltyRedemptionAuditLog } from '../../growth/loyalty/loyalty-points-redemption/entities/loyalty-redemption-audit-log.entity';
import { LoyaltyRewardsRedemption } from '../../growth/loyalty/loyalty-rewards-redemptions/entities/loyalty-rewards-redemption.entity';
import { computeEarnedLoyaltyPoints } from '../../growth/loyalty/utils/loyalty-points-calculation.util';

const DEMO_LOYALTY_MARKER = 'DEMO LOYALTY';
const TAX_RATE = 0.1;

interface DemoOrderSpec {
  daysAgo: number;
  minutesAgo: number;
  subtotal: number;
  guestCount: number;
}

const DEMO_ORDERS: DemoOrderSpec[] = [
  { daysAgo: 18, minutesAgo: 0, subtotal: 28.0, guestCount: 2 },
  { daysAgo: 11, minutesAgo: 0, subtotal: 45.0, guestCount: 3 },
  { daysAgo: 3, minutesAgo: 0, subtotal: 62.5, guestCount: 4 },
  { daysAgo: 0, minutesAgo: 20, subtotal: 84.0, guestCount: 4 },
];

interface CustomerBalanceState {
  id: number;
  customerId: number;
  currentPoints: number;
  lifetimePoints: number;
  dirty: boolean;
}

interface PlannedPointRedemption {
  orderIndex: number;
  points: number;
  amount: number;
}

interface PlannedRewardRedemption {
  orderIndex: number;
  reward: LoyaltyReward;
  costPoints: number;
}

function roundMoney(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function makePastDate(now: Date, daysAgo: number, minutesAgo = 0): Date {
  const ms =
    now.getTime() - daysAgo * 24 * 60 * 60 * 1000 - minutesAgo * 60 * 1000;
  return new Date(ms);
}

function computeOrderEarnPoints(
  program: LoyaltyProgram,
  orderSubtotal: number,
): number {
  return Math.max(10, computeEarnedLoyaltyPoints(orderSubtotal, program, 1));
}

function computePointRedemptionSpec(
  redeemRate: number,
  minPointsToRedeem: number,
  targetCurrencyAmount: number,
  orderTotal: number,
): { points: number; amount: number } | null {
  if (!Number.isFinite(redeemRate) || redeemRate <= 0) {
    return null;
  }
  const maxAllowedAmount = roundMoney(orderTotal * 0.5);
  const desiredAmount = Math.min(targetCurrencyAmount, maxAllowedAmount);
  const rawPoints = Math.max(
    Math.round(desiredAmount * redeemRate),
    minPointsToRedeem > 0 ? minPointsToRedeem : 0,
    1,
  );
  const maxPointsForOrder = Math.floor(orderTotal * redeemRate);
  const points =
    maxPointsForOrder >= 1 ? Math.min(rawPoints, maxPointsForOrder) : rawPoints;
  if (points <= 0) {
    return null;
  }
  const amount = roundMoney(points / redeemRate);
  if (amount <= 0) {
    return null;
  }
  return { points, amount };
}

function isCollaboratorActive(collaborator: Collaborator): boolean {
  return (
    collaborator.status === CollaboratorStatus.ACTIVE ||
    collaborator.status === CollaboratorStatus.ACTIVO
  );
}

async function resolveCollaboratorAndCashier(
  manager: EntityManager,
  merchant: Merchant,
): Promise<{ collaborator: Collaborator; cashierUserId: number } | null> {
  const collaboratorRepo = manager.getRepository(Collaborator);
  const collaborators = await collaboratorRepo.find({
    where: { merchant_id: merchant.id },
    order: { id: 'ASC' },
  });

  if (collaborators.length > 0) {
    const active = collaborators.filter(isCollaboratorActive);
    const pool = active.length > 0 ? active : collaborators;
    const cashier = pool.find((c) => c.role === CollaboratorShiftRole.CASHIER);
    const managerCollab = pool.find(
      (c) => c.role === CollaboratorShiftRole.MANAGER,
    );
    const selected = cashier ?? managerCollab ?? pool[0];
    return {
      collaborator: selected,
      cashierUserId: Number(selected.user_id),
    };
  }

  // No collaborator exists for this merchant; try creating one for an existing merchant user
  // who is not already linked to another collaborator (collaborator.user_id is unique).
  const merchantUsers = await manager.find(User, {
    where: { merchantId: merchant.id },
    order: { id: 'ASC' },
  });
  const sortedUsers = [
    ...merchantUsers.filter((u) => u.isActive),
    ...merchantUsers.filter((u) => !u.isActive),
  ];

  for (const user of sortedUsers) {
    const existingForUser = await collaboratorRepo.findOne({
      where: { user_id: user.id },
    });
    if (existingForUser) {
      continue;
    }
    const created = await collaboratorRepo.save(
      collaboratorRepo.create({
        user_id: user.id,
        merchant_id: merchant.id,
        name: user.username || `Demo Cashier M${merchant.id}`,
        employeeId: `DEMO-LOY-M${merchant.id}`,
        department: 'POS',
        role: CollaboratorShiftRole.CASHIER,
        status: CollaboratorStatus.ACTIVE,
        shift_id: null,
      }),
    );
    return {
      collaborator: created,
      cashierUserId: Number(user.id),
    };
  }

  return null;
}

async function resolveOrCreateCashDrawer(
  manager: EntityManager,
  merchant: Merchant,
  collaborator: Collaborator,
  now: Date,
): Promise<{ cashDrawer: CashDrawer; createdDrawer: boolean }> {
  const cashDrawerRepo = manager.getRepository(CashDrawer);
  const existingOpen = await cashDrawerRepo.findOne({
    where: { merchant_id: merchant.id, status: CashDrawerStatus.OPEN },
    order: { id: 'ASC' },
  });
  if (existingOpen) {
    return { cashDrawer: existingOpen, createdDrawer: false };
  }

  const existingAny = await cashDrawerRepo.findOne({
    where: { merchant_id: merchant.id },
    order: { id: 'ASC' },
  });
  if (existingAny) {
    return { cashDrawer: existingAny, createdDrawer: false };
  }

  const shiftRepo = manager.getRepository(Shift);
  let shift = await shiftRepo.findOne({
    where: { merchantId: merchant.id, status: ShiftStatus.ACTIVE },
    order: { id: 'ASC' },
  });
  if (!shift) {
    shift = await shiftRepo.findOne({
      where: { merchantId: merchant.id },
      order: { id: 'ASC' },
    });
  }
  if (!shift) {
    shift = await shiftRepo.save(
      shiftRepo.create({
        merchantId: merchant.id,
        startTime: makePastDate(now, 20),
        role: ShiftRole.CASHIER,
        status: ShiftStatus.ACTIVE,
        current_balance: 0,
      }),
    );
  }

  const createdDrawer = await cashDrawerRepo.save(
    cashDrawerRepo.create({
      merchant_id: merchant.id,
      shift_id: shift.id,
      opening_balance: 200,
      current_balance: 200,
      closing_balance: null,
      opened_by: collaborator.id,
      closed_by: null,
      status: CashDrawerStatus.OPEN,
    }),
  );

  return { cashDrawer: createdDrawer, createdDrawer: true };
}

async function hasExistingDemoLoyaltyActivity(
  manager: EntityManager,
  merchantId: number,
): Promise<boolean> {
  const existingPointTxns = await manager
    .getRepository(LoyaltyPointTransaction)
    .createQueryBuilder('lpt')
    .innerJoin('lpt.loyaltyCustomer', 'lc')
    .innerJoin('lc.loyaltyProgram', 'lp')
    .where('lp.merchantId = :merchantId', { merchantId })
    .andWhere('lpt.description LIKE :marker', {
      marker: `%${DEMO_LOYALTY_MARKER}%`,
    })
    .getCount();

  if (existingPointTxns > 0) {
    return true;
  }

  const existingDemoOrders = await manager
    .getRepository(Order)
    .createQueryBuilder('o')
    .where('o.merchant_id = :merchantId', { merchantId })
    .andWhere(
      '(o.displayId LIKE :marker OR o.order_number LIKE :orderPrefix)',
      {
        marker: `%${DEMO_LOYALTY_MARKER}%`,
        orderPrefix: `DL-M${merchantId}-%`,
      },
    )
    .getCount();

  return existingDemoOrders > 0;
}

function applyPointsDelta(
  state: CustomerBalanceState,
  pointsDelta: number,
): void {
  state.currentPoints += pointsDelta;
  if (pointsDelta > 0) {
    state.lifetimePoints += pointsDelta;
  }
  state.dirty = true;
}

async function seedMerchantLoyaltyActivity(
  manager: EntityManager,
  merchant: Merchant,
): Promise<boolean> {
  // 1. Check active loyalty program
  const program = await manager.findOne(LoyaltyProgram, {
    where: { merchantId: merchant.id, is_active: true },
    order: { id: 'ASC' },
  });
  if (!program) {
    console.log(
      `[demo-loyalty] merchant ${merchant.id} skipped (no active loyalty program).`,
    );
    return false;
  }

  // 2. Check active loyalty customers
  const loyaltyCustomers = await manager.find(LoyaltyCustomer, {
    where: { loyaltyProgramId: program.id, is_active: true },
    order: { id: 'ASC' },
  });
  if (loyaltyCustomers.length === 0) {
    console.log(
      `[demo-loyalty] merchant ${merchant.id} skipped (no active loyalty customers).`,
    );
    return false;
  }

  // 3. Idempotency check
  if (await hasExistingDemoLoyaltyActivity(manager, merchant.id)) {
    console.log(
      `[demo-loyalty] merchant ${merchant.id} skipped (already has demo loyalty activity).`,
    );
    return false;
  }

  // 4. Resolve collaborator and cashier user for orders, cash transactions, and audit logs
  const staff = await resolveCollaboratorAndCashier(manager, merchant);
  if (!staff) {
    console.log(
      `[demo-loyalty] merchant ${merchant.id} skipped (no collaborator or eligible user found).`,
    );
    return false;
  }
  const { collaborator, cashierUserId } = staff;

  const now = new Date();

  // 5. Resolve existing tables (optional FK on orders) and cash drawer for payments
  const tables = await manager.find(Table, {
    where: { merchant_id: merchant.id },
    order: { id: 'ASC' },
  });
  const { cashDrawer, createdDrawer } = await resolveOrCreateCashDrawer(
    manager,
    merchant,
    collaborator,
    now,
  );

  // 6. Load active rewards for this program
  const activeRewards = await manager.find(LoyaltyReward, {
    where: { loyaltyProgramId: program.id, is_active: true },
    order: { costPoints: 'ASC', id: 'ASC' },
  });

  // Normalize bigint/numeric fields to JS numbers before arithmetic
  const customerStates: CustomerBalanceState[] = loyaltyCustomers.map((lc) => ({
    id: Number(lc.id),
    customerId: Number(lc.customerId),
    currentPoints: Number(lc.currentPoints ?? 0),
    lifetimePoints: Number(lc.lifetimePoints ?? 0),
    dirty: false,
  }));

  // Plan order totals and point earns
  const orderTotals = DEMO_ORDERS.map((spec) => {
    const taxTotal = roundMoney(spec.subtotal * TAX_RATE);
    const total = roundMoney(spec.subtotal + taxTotal);
    const earnPoints = computeOrderEarnPoints(program, spec.subtotal);
    const orderDate = makePastDate(now, spec.daysAgo, spec.minutesAgo);
    return { spec, taxTotal, total, earnPoints, orderDate };
  });

  // Plan point redemptions (up to 2: on Order 1 [11d ago] and Order 3 [today])
  const redeemRate = Number(program.redeem_points_per_currency ?? 0);
  const minPointsToRedeem = Number(program.min_points_to_redeem ?? 0);
  const plannedPointRedemptions: PlannedPointRedemption[] = [];

  if (Number.isFinite(redeemRate) && redeemRate > 0) {
    const firstRedemption = computePointRedemptionSpec(
      redeemRate,
      minPointsToRedeem,
      2.5,
      orderTotals[1].total,
    );
    if (firstRedemption) {
      plannedPointRedemptions.push({
        orderIndex: 1,
        points: firstRedemption.points,
        amount: firstRedemption.amount,
      });
    }

    const secondRedemption = computePointRedemptionSpec(
      redeemRate,
      minPointsToRedeem,
      5.0,
      orderTotals[3].total,
    );
    if (secondRedemption) {
      plannedPointRedemptions.push({
        orderIndex: 3,
        points: secondRedemption.points,
        amount: secondRedemption.amount,
      });
    }
  }

  // Plan reward redemptions (up to 2: on Order 2 [3d ago] and Order 3 [today])
  const plannedRewardRedemptions: PlannedRewardRedemption[] = [];
  const validRewards = activeRewards.filter((r) => Number(r.costPoints) > 0);
  if (validRewards.length >= 1) {
    plannedRewardRedemptions.push({
      orderIndex: 2,
      reward: validRewards[0],
      costPoints: Number(validRewards[0].costPoints),
    });
  }
  if (validRewards.length >= 2) {
    plannedRewardRedemptions.push({
      orderIndex: 3,
      reward: validRewards[1],
      costPoints: Number(validRewards[1].costPoints),
    });
  }

  // Choose which loyalty customer owns each order so redemptions are always affordable
  // without ever letting current_points drop below 0.
  const fundedCustomer = customerStates[0];
  const orderCustomerStates: CustomerBalanceState[] = [];

  const requiredDebitsByOrder = new Map<number, number>();
  for (const pr of plannedPointRedemptions) {
    requiredDebitsByOrder.set(
      pr.orderIndex,
      (requiredDebitsByOrder.get(pr.orderIndex) ?? 0) + pr.points,
    );
  }
  for (const rr of plannedRewardRedemptions) {
    requiredDebitsByOrder.set(
      rr.orderIndex,
      (requiredDebitsByOrder.get(rr.orderIndex) ?? 0) + rr.costPoints,
    );
  }

  // Track projected available points per customer when selecting natural assignments
  const projectedPoints = new Map<number, number>(
    customerStates.map((cs) => [cs.id, cs.currentPoints]),
  );

  for (let i = 0; i < orderTotals.length; i++) {
    const needed = requiredDebitsByOrder.get(i) ?? 0;
    const earn = orderTotals[i].earnPoints;
    const candidate = customerStates[i % customerStates.length];
    const candidateProjected = (projectedPoints.get(candidate.id) ?? 0) + earn;

    if (needed === 0 || candidateProjected >= needed) {
      orderCustomerStates.push(candidate);
      projectedPoints.set(candidate.id, candidateProjected - needed);
    } else {
      // Assign to fundedCustomer, which will be topped up by the positive MANUAL_ADJUST
      orderCustomerStates.push(fundedCustomer);
      projectedPoints.set(
        fundedCustomer.id,
        (projectedPoints.get(fundedCustomer.id) ?? 0) + earn - needed,
      );
    }
  }

  // Ensure fundedCustomer has enough balance before any redemptions via the positive MANUAL_ADJUST
  const fundedProjectedAfterAll = projectedPoints.get(fundedCustomer.id) ?? 0;
  const positiveAdjustPoints = Math.max(
    150,
    fundedProjectedAfterAll < 0 ? Math.abs(fundedProjectedAfterAll) + 100 : 150,
  );

  // 7. Create demo orders and ACTIVE cash transactions (payments)
  const orderRepo = manager.getRepository(Order);
  const cashTransactionRepo = manager.getRepository(CashTransaction);
  const pointTxnRepo = manager.getRepository(LoyaltyPointTransaction);
  const lockRepo = manager.getRepository(LoyaltyPointsLock);
  const auditRepo = manager.getRepository(LoyaltyRedemptionAuditLog);
  const rewardRedemptionRepo = manager.getRepository(LoyaltyRewardsRedemption);

  const savedOrders: Order[] = [];
  const savedPayments: CashTransaction[] = [];
  let totalSalesAmount = 0;
  let pointTxnCount = 0;

  for (let i = 0; i < orderTotals.length; i++) {
    const { spec, taxTotal, total, earnPoints, orderDate } = orderTotals[i];
    const customerState = orderCustomerStates[i];
    const table = tables.length > 0 ? tables[i % tables.length] : null;
    const orderNumber = `DL-M${merchant.id}-${String(i + 1).padStart(2, '0')}`;

    const savedOrder = await orderRepo.save(
      orderRepo.create({
        merchant_id: merchant.id,
        table_id: table ? table.id : null,
        collaborator_id: collaborator.id,
        subscription_id: null,
        cash_shift_id: null,
        shift_id: cashDrawer.shift_id,
        type: table ? OrderType.DINE_IN : OrderType.TAKE_OUT,
        status: OrderBusinessStatus.PAID,
        customer_id: customerState.customerId,
        logical_status: OrderStatus.ACTIVE,
        order_number: orderNumber,
        displayId: `${DEMO_LOYALTY_MARKER} #${i + 1}`,
        source: OrderSource.POS,
        guest_count: spec.guestCount,
        subtotal: spec.subtotal,
        tax_total: taxTotal,
        discount_total: 0,
        manual_tip_total: 0,
        tip_total: 0,
        total,
        paid_total: total,
        balance_due: 0,
        is_paid: true,
        delivery_address: null,
        delivery_zone_id: null,
        delivery_fee: 0,
        delivery_status: DeliveryStatus.UNASSIGNED,
        kitchen_status: KitchenStatus.COMPLETED,
        preparing_at: new Date(orderDate.getTime() - 10 * 60 * 1000),
        ready_at: orderDate,
        created_at: orderDate,
        closed_at: orderDate,
        updated_at: orderDate,
        loyalty_points_awarded_at: orderDate,
      }),
    );
    savedOrders.push(savedOrder);

    const savedPayment = await cashTransactionRepo.save(
      cashTransactionRepo.create({
        cash_drawer_id: cashDrawer.id,
        order_id: savedOrder.id,
        type: CashTransactionType.SALE,
        amount: total,
        collaborator_id: collaborator.id,
        status: CashTransactionStatus.ACTIVE,
        notes: `${DEMO_LOYALTY_MARKER} - Payment for order ${orderNumber}`,
        shift_id: null,
        created_at: orderDate,
        updated_at: orderDate,
      }),
    );
    savedPayments.push(savedPayment);
    totalSalesAmount = roundMoney(totalSalesAmount + total);

    // ORDER earn transaction (positive, linked to order and payment)
    await pointTxnRepo.save(
      pointTxnRepo.create({
        loyaltyCustomerId: customerState.id,
        orderId: savedOrder.id,
        paymentId: savedPayment.id,
        source: LoyaltyPointsSource.ORDER,
        points: earnPoints,
        description: `${DEMO_LOYALTY_MARKER} - Points earned on order ${orderNumber}`,
        createdAt: orderDate,
        is_active: true,
      }),
    );
    applyPointsDelta(customerState, earnPoints);
    pointTxnCount++;
  }

  // Keep newly created cash drawer balance consistent with demo sales
  if (createdDrawer) {
    await manager
      .getRepository(CashDrawer)
      .update(
        { id: cashDrawer.id },
        { current_balance: roundMoney(200 + totalSalesAmount) },
      );
  }

  // 8. Positive MANUAL_ADJUST transaction (15 days ago — within Last 30, before redemptions)
  const positiveAdjustDate = makePastDate(now, 15);
  await pointTxnRepo.save(
    pointTxnRepo.create({
      loyaltyCustomerId: fundedCustomer.id,
      orderId: null,
      paymentId: null,
      source: LoyaltyPointsSource.MANUAL_ADJUST,
      points: positiveAdjustPoints,
      description: `${DEMO_LOYALTY_MARKER} - Loyalty welcome bonus adjustment`,
      createdAt: positiveAdjustDate,
      is_active: true,
    }),
  );
  applyPointsDelta(fundedCustomer, positiveAdjustPoints);
  pointTxnCount++;

  // 9. Point redemptions: loyalty_points_locks + loyalty_redemption_audit_logs + REDEMPTION txns
  let pointRedemptionCount = 0;
  for (const planned of plannedPointRedemptions) {
    const order = savedOrders[planned.orderIndex];
    const customerState = orderCustomerStates[planned.orderIndex];
    const baseDate = orderTotals[planned.orderIndex].orderDate;

    if (customerState.currentPoints < planned.points) {
      continue;
    }

    const consumedAt = new Date(baseDate.getTime() + 15 * 1000);
    const expiresAt = new Date(baseDate.getTime() + 120 * 1000);

    const savedLock = await lockRepo.save(
      lockRepo.create({
        merchant_id: merchant.id,
        loyalty_customer_id: customerState.id,
        order_id: order.id,
        reserved_points: planned.points,
        reserved_amount: planned.amount,
        status: LoyaltyPointsLockStatus.CONSUMED,
        created_by_user_id: cashierUserId,
        expires_at: expiresAt,
        consumed_at: consumedAt,
        created_at: baseDate,
      }),
    );

    await auditRepo.save(
      auditRepo.create({
        merchant_id: merchant.id,
        order_id: order.id,
        loyalty_customer_id: customerState.id,
        loyalty_points_lock_id: Number(savedLock.id),
        cashier_user_id: cashierUserId,
        redeemed_points: planned.points,
        redeemed_amount: planned.amount,
        created_at: consumedAt,
      }),
    );

    await pointTxnRepo.save(
      pointTxnRepo.create({
        loyaltyCustomerId: customerState.id,
        orderId: order.id,
        paymentId: null,
        source: LoyaltyPointsSource.REDEMPTION,
        points: -planned.points,
        description: `${DEMO_LOYALTY_MARKER} - Points redeemed on order ${order.order_number}`,
        createdAt: consumedAt,
        is_active: true,
      }),
    );
    applyPointsDelta(customerState, -planned.points);
    pointTxnCount++;
    pointRedemptionCount++;
  }

  // 10. Reward redemptions: loyalty_rewards_redemptions + REDEMPTION txns
  let rewardRedemptionCount = 0;
  for (const planned of plannedRewardRedemptions) {
    const order = savedOrders[planned.orderIndex];
    const customerState = orderCustomerStates[planned.orderIndex];
    const baseDate = orderTotals[planned.orderIndex].orderDate;

    if (customerState.currentPoints < planned.costPoints) {
      continue;
    }

    const redeemedAt = new Date(baseDate.getTime() + 30 * 1000);

    await rewardRedemptionRepo.save(
      rewardRedemptionRepo.create({
        loyaltyCustomerId: customerState.id,
        rewardId: planned.reward.id,
        orderId: order.id,
        redeemedPoints: planned.costPoints,
        redeemedAt,
        isActive: true,
      }),
    );

    await pointTxnRepo.save(
      pointTxnRepo.create({
        loyaltyCustomerId: customerState.id,
        orderId: order.id,
        paymentId: null,
        source: LoyaltyPointsSource.REDEMPTION,
        points: -planned.costPoints,
        description: `${DEMO_LOYALTY_MARKER} - Reward redemption: ${planned.reward.name}`,
        createdAt: redeemedAt,
        is_active: true,
      }),
    );
    applyPointsDelta(customerState, -planned.costPoints);
    pointTxnCount++;
    rewardRedemptionCount++;
  }

  // Fallback: ensure at least one REDEMPTION point transaction even if redeemRate <= 0 and no active rewards
  if (pointRedemptionCount === 0 && rewardRedemptionCount === 0) {
    const fallbackCustomer =
      customerStates.find((cs) => cs.currentPoints >= 10) ?? fundedCustomer;
    const fallbackPoints = Math.min(20, fallbackCustomer.currentPoints);
    if (fallbackPoints > 0) {
      const fallbackDate = makePastDate(now, 2);
      await pointTxnRepo.save(
        pointTxnRepo.create({
          loyaltyCustomerId: fallbackCustomer.id,
          orderId: savedOrders[2].id,
          paymentId: null,
          source: LoyaltyPointsSource.REDEMPTION,
          points: -fallbackPoints,
          description: `${DEMO_LOYALTY_MARKER} - Points redeemed on order ${savedOrders[2].order_number}`,
          createdAt: fallbackDate,
          is_active: true,
        }),
      );
      applyPointsDelta(fallbackCustomer, -fallbackPoints);
      pointTxnCount++;
    }
  }

  // 11. Negative MANUAL_ADJUST transaction (5 days ago — within Last 7)
  const negativeAdjustCandidate =
    customerStates.find(
      (cs) => cs.id !== fundedCustomer.id && cs.currentPoints >= 10,
    ) ??
    customerStates.find((cs) => cs.currentPoints >= 10) ??
    customerStates.find((cs) => cs.currentPoints >= 1);

  if (negativeAdjustCandidate) {
    const negativeAdjustPoints = Math.min(
      25,
      Math.max(1, Math.floor(negativeAdjustCandidate.currentPoints / 4)),
    );
    const negativeAdjustDate = makePastDate(now, 5);
    await pointTxnRepo.save(
      pointTxnRepo.create({
        loyaltyCustomerId: negativeAdjustCandidate.id,
        orderId: null,
        paymentId: null,
        source: LoyaltyPointsSource.MANUAL_ADJUST,
        points: -negativeAdjustPoints,
        description: `${DEMO_LOYALTY_MARKER} - Manual points correction adjustment`,
        createdAt: negativeAdjustDate,
        is_active: true,
      }),
    );
    applyPointsDelta(negativeAdjustCandidate, -negativeAdjustPoints);
    pointTxnCount++;
  }

  // 12. Persist updated loyalty_customers balances within the same DB transaction
  const loyaltyCustomerRepo = manager.getRepository(LoyaltyCustomer);
  for (const state of customerStates) {
    if (!state.dirty) {
      continue;
    }
    await loyaltyCustomerRepo.update(
      { id: state.id },
      {
        currentPoints: Math.max(0, state.currentPoints),
        lifetimePoints: Math.max(0, state.lifetimePoints),
      },
    );
  }

  const notes: string[] = [];
  if (pointRedemptionCount === 0) {
    notes.push(
      `point redemptions skipped (redeem_points_per_currency=${redeemRate})`,
    );
  }
  if (rewardRedemptionCount === 0) {
    notes.push('reward redemptions skipped (no eligible active rewards)');
  }
  const suffix = notes.length > 0 ? ` [${notes.join('; ')}]` : '';

  console.log(
    `[demo-loyalty] merchant ${merchant.id} (${merchant.name}): created ${savedOrders.length} orders, ${savedPayments.length} payments, ${pointTxnCount} point transactions, ${pointRedemptionCount} point redemptions (locks + audit logs), ${rewardRedemptionCount} reward redemptions.${suffix}`,
  );
  return true;
}

/**
 * Seeds demo loyalty activity (closed/paid orders, cash transaction payments,
 * loyalty point transactions, point redemption locks + audit logs, and reward
 * redemptions) for every merchant that has an active loyalty program and at
 * least one active loyalty customer. Runs one transaction per merchant and is
 * safe to re-run (idempotent).
 */
export async function seedDemoLoyaltyActivity(
  dataSource: DataSource,
): Promise<void> {
  const merchants = await dataSource.getRepository(Merchant).find({
    select: ['id', 'name'],
    order: { id: 'ASC' },
  });

  if (merchants.length === 0) {
    console.log('[demo-loyalty] No merchants found; nothing to seed.');
    return;
  }

  let createdCount = 0;
  let skippedCount = 0;

  for (const merchant of merchants) {
    const created = await dataSource.transaction((manager) =>
      seedMerchantLoyaltyActivity(manager, merchant),
    );
    if (created) {
      createdCount++;
    } else {
      skippedCount++;
    }
  }

  console.log(
    `[demo-loyalty] Summary: ${createdCount} merchant(s) seeded, ${skippedCount} skipped (total: ${merchants.length}).`,
  );
}
