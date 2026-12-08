// Historias 11 y 12 de Billing API de punta a punta: HTTP real contra la app completa sobre la
// base desechable (con las migraciones ReceiptCompanyLink y ReceiptLoyaltyDiscount), sin mocks.
// - PATCH /api/v1/billing/receipts/:id/assign-partner y GET /api/v1/billing/partners/:id/statement
// - POST /api/v1/billing/receipts/:id/apply-loyalty
import { Logger } from '@nestjs/common';
import * as request from 'supertest';
import { App } from 'supertest/types';
import { createE2eApp, E2eApp } from './app';
import { registerTenant, statusWithBody, Tenant } from './fixtures';
import { FISCAL_LOCK_MESSAGE } from '../../src/core/billing-transactions/receipts/utils/fiscal-lock.util';

interface ReceiptRow {
  subtotal: string;
  total_tax: string;
  total_discount: string;
  loyalty_discount: string;
  grand_total: string;
  customer_id: number | null;
  supplier_id: number | null;
  company_id: number | null;
}

interface StatementInvoice {
  receipt_id: number;
  order_id: number;
  link_source: string;
  grand_total: number;
  credited_total: number;
  debited_total: number;
  net_total: number;
  paid_amount: number;
  balance_due: number;
}

interface Statement {
  customer: { id: number; name: string };
  summary: Record<string, number>;
  invoices: StatementInvoice[];
  adjustment_notes: {
    receipt_id: number;
    note_type: string;
    signed_amount: number;
  }[];
}

describe('Billing partner account & loyalty redemption (e2e, Historias 11 y 12)', () => {
  let e2e: E2eApp;
  let server: App;
  let tenantA: Tenant;
  let tenantB: Tenant;
  let companyA: number;
  let companyB: number;
  let collaboratorA: number;

  // Clientes del directorio CORE: alice, bob y dave en el merchant A; carol en el B.
  let alice: number;
  let bob: number;
  let dave: number;
  let carol: number;

  // Recibos del merchant A.
  let r1: number; // factura de una orden de alice (sin enlace explícito)
  let r2: number; // orden de bob; se asigna a alice por la API
  let r3: number; // orden de alice; se asigna a bob por la API
  let r4: number; // orden de alice; bloqueado fiscalmente, con nota de crédito y de débito
  let r5: number; // orden de dave; recibe cupón y puntos de lealtad
  let order5: number;

  // Lealtad de dave (programa del merchant A: 100 puntos = 1.00, mínimo 100 puntos).
  let daveLoyalty: number;

  const auth = (tenant: Tenant) => ({
    Authorization: `Bearer ${tenant.token}`,
  });
  const api = (
    method: 'get' | 'post' | 'patch',
    path: string,
    tenant: Tenant = tenantA,
  ) => request(server)[method](`/api${path}`).set(auth(tenant));
  const sql = <T = Record<string, unknown>>(
    query: string,
    params?: unknown[],
  ) => e2e.dataSource.query<T>(query, params);

  const createCustomer = async (tenant: Tenant, name: string) => {
    const res = await api('post', '/customers', tenant)
      .send({
        name,
        email: `${name.toLowerCase()}@billing.example.com`,
        address: '1 Customer Ave',
        city: 'Miami',
        state: 'Florida',
        country: 'United States',
      })
      .expect(statusWithBody(201));
    const body = res.body as { data?: { id: number }; id?: number };
    return Number(body.data?.id ?? body.id);
  };

  /** Orden del merchant A con sus importes de cobro (paid_total / balance_due). */
  const insertOrder = async (
    customerId: number,
    number: string,
    amounts: { total: number; paid: number },
  ) => {
    const due = amounts.total - amounts.paid;
    const [row] = await sql<{ id: number }[]>(
      `INSERT INTO orders (merchant_id, collaborator_id, type, status, customer_id, order_number,
                           subtotal, total, paid_total, balance_due, is_paid)
       VALUES ($1, $2, 'take_out', $3, $4, $5, $6, $6, $7, $8, $9)
       RETURNING id`,
      [
        tenantA.merchantId,
        collaboratorA,
        due === 0 ? 'paid' : 'partially_paid',
        customerId,
        number,
        amounts.total,
        amounts.paid,
        due,
        due === 0,
      ],
    );
    return Number(row.id);
  };

  const insertReceipt = async (
    orderId: number,
    invoiceNumber: string,
    totals: { subtotal: number; tax: number; grand: number },
    createdAt: string,
  ) => {
    const [row] = await sql<{ id: number }[]>(
      `INSERT INTO receipts (order_id, merchant_id, type, invoice_number, subtotal, total_tax,
                             total_discount, grand_total, currency, created_at, updated_at)
       VALUES ($1, $2, 'INVOICE', $3, $4, $5, 0, $6, 'USD', $7, $7)
       RETURNING id`,
      [
        orderId,
        tenantA.merchantId,
        invoiceNumber,
        totals.subtotal,
        totals.tax,
        totals.grand,
        createdAt,
      ],
    );
    return Number(row.id);
  };

  const receiptRow = async (id: number) =>
    (
      await sql<ReceiptRow[]>(
        `SELECT subtotal, total_tax, total_discount, loyalty_discount, grand_total,
                customer_id, supplier_id, company_id
         FROM receipts WHERE id = $1`,
        [id],
      )
    )[0];

  const auditRows = (receiptId: number, action: string) =>
    sql<
      {
        user_id: number;
        role: string;
        previous_values: Record<string, number>;
        new_values: Record<string, number>;
        metadata: Record<string, unknown>;
      }[]
    >(
      `SELECT user_id, role, previous_values, new_values, metadata
       FROM receipt_audit_logs WHERE receipt_id = $1 AND action = $2 ORDER BY id`,
      [receiptId, action],
    );

  const pointsOf = async (loyaltyCustomerId: number) =>
    Number(
      (
        await sql<{ current_points: number }[]>(
          `SELECT current_points FROM loyalty_customers WHERE id = $1`,
          [loyaltyCustomerId],
        )
      )[0].current_points,
    );

  const coupon = async (code: string) =>
    (
      await sql<
        { status: string; order_id: number | null; redeemed_at: Date | null }[]
      >(
        `SELECT status, order_id, redeemed_at FROM loyalty_coupons WHERE code = $1`,
        [code],
      )
    )[0];

  const ledger = (loyaltyCustomerId: number) =>
    sql<{ points: number; source: string; order_id: number | null }[]>(
      `SELECT points, source, order_id FROM loyalty_point_transactions
       WHERE loyalty_customer_id = $1 ORDER BY id`,
      [loyaltyCustomerId],
    );

  const statement = async (customerId: number, query = '') =>
    (
      await api(
        'get',
        `/v1/billing/partners/${customerId}/statement${query}`,
      ).expect(statusWithBody(200))
    ).body.data as Statement;

  beforeAll(async () => {
    e2e = await createE2eApp();
    server = e2e.app.getHttpServer() as App;
    tenantA = await registerTenant(e2e.app, e2e.planId, 'billing-a');
    tenantB = await registerTenant(e2e.app, e2e.planId, 'billing-b');

    const companyOf = async (merchantId: number) =>
      Number(
        (
          await sql<{ companyId: number }[]>(
            `SELECT "companyId" FROM merchant WHERE id = $1`,
            [merchantId],
          )
        )[0].companyId,
      );
    companyA = await companyOf(tenantA.merchantId);
    companyB = await companyOf(tenantB.merchantId);

    const collaborator = await api('post', '/collaborators')
      .send({
        user_id: tenantA.userId,
        merchant_id: tenantA.merchantId,
        name: 'E2E Cashier',
        role: 'cashier',
        status: 'active',
      })
      .expect(statusWithBody(201));
    collaboratorA = (collaborator.body as { data: { id: number } }).data.id;

    alice = await createCustomer(tenantA, 'Alice');
    bob = await createCustomer(tenantA, 'Bob');
    dave = await createCustomer(tenantA, 'Dave');
    carol = await createCustomer(tenantB, 'Carol');

    // Facturas de alice / bob: subtotal + 19 % de IVA; cobros parciales en la orden.
    const o1 = await insertOrder(alice, 'ORD-1', { total: 119, paid: 50 });
    const o2 = await insertOrder(bob, 'ORD-2', { total: 60, paid: 60 });
    const o3 = await insertOrder(alice, 'ORD-3', { total: 35, paid: 0 });
    const o4 = await insertOrder(alice, 'ORD-4', { total: 80, paid: 80 });
    r1 = await insertReceipt(
      o1,
      'INV-1',
      { subtotal: 100, tax: 19, grand: 119 },
      '2026-11-01 10:00:00',
    );
    r2 = await insertReceipt(
      o2,
      'INV-2',
      { subtotal: 50.42, tax: 9.58, grand: 60 },
      '2026-11-02 10:00:00',
    );
    r3 = await insertReceipt(
      o3,
      'INV-3',
      { subtotal: 29.41, tax: 5.59, grand: 35 },
      '2026-11-03 10:00:00',
    );
    r4 = await insertReceipt(
      o4,
      'INV-4',
      { subtotal: 67.23, tax: 12.77, grand: 80 },
      '2026-11-04 10:00:00',
    );

    // r4: bloqueo fiscal y notas de ajuste por las rutas reales (Historias 7 y 11 de receipts).
    await api('patch', `/receipts/${r4}/lock`).expect(statusWithBody(200));
    await api('post', `/billing/receipts/${r4}/adjustments`)
      .send({
        noteType: 'CREDIT_NOTE',
        adjustmentAmount: 20,
        reasonCode: 'PARTIAL_RETURN',
      })
      .expect(statusWithBody(201));
    await api('post', `/billing/receipts/${r4}/adjustments`)
      .send({
        noteType: 'DEBIT_NOTE',
        adjustmentAmount: 5,
        reasonCode: 'MISSED_CHARGE',
      })
      .expect(statusWithBody(201));

    // r5 (dave): una línea de 100.00 y un IVA del 19 % a nivel recibo → 119.00.
    order5 = await insertOrder(dave, 'ORD-5', { total: 119, paid: 0 });
    r5 = await insertReceipt(
      order5,
      'INV-5',
      { subtotal: 100, tax: 19, grand: 119 },
      '2026-11-05 10:00:00',
    );
    await sql(
      `INSERT INTO receipt_items (receipt_id, name, quantity, unit_price, subtotal, discount_amount, total)
       VALUES ($1, 'E2E Burger', 2, 50, 100, 0, 100)`,
      [r5],
    );
    await sql(
      `INSERT INTO receipt_taxes (receipt_id, name, rate, amount, scope)
       VALUES ($1, 'IVA', 19, 19, 'RECEIPT')`,
      [r5],
    );

    const [program] = await sql<{ id: number }[]>(
      `INSERT INTO loyalty_programs ("merchantId", name, points_per_currency, redeem_points_per_currency, min_points_to_redeem)
       VALUES ($1, 'E2E Rewards', 1, 100, 100) RETURNING id`,
      [tenantA.merchantId],
    );
    const [reward] = await sql<{ id: number }[]>(
      `INSERT INTO loyalty_reward (loyalty_program_id, type, name, description, cost_points, discount_value)
       VALUES ($1, 'DISCOUNT', '10 off', 'E2E coupon reward', 1000, 10) RETURNING id`,
      [program.id],
    );
    const [loyaltyCustomer] = await sql<{ id: number }[]>(
      `INSERT INTO loyalty_customers (loyalty_program_id, customer_id, current_points, lifetime_points)
       VALUES ($1, $2, 1200, 1200) RETURNING id`,
      [program.id, dave],
    );
    daveLoyalty = Number(loyaltyCustomer.id);
    for (const [code, status, value, expiresAt] of [
      ['WELCOME10', 'ACTIVE', 10, '2099-01-01 00:00:00'],
      ['OLD5', 'ACTIVE', 5, '2020-01-01 00:00:00'],
      ['USED5', 'REDEEMED', 5, '2099-01-01 00:00:00'],
    ] as const) {
      await sql(
        `INSERT INTO loyalty_coupons (loyalty_customer_id, code, reward_id, status, discount_value, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [daveLoyalty, code, reward.id, status, value, expiresAt],
      );
    }
  });

  afterAll(async () => {
    await e2e?.app.close();
  });

  describe('Historia 11 — PATCH /api/v1/billing/receipts/:id/assign-partner', () => {
    it('links a receipt to an authorized customer and company (200, persisted, PARTNER_ASSIGNED audit)', async () => {
      const res = await api(
        'patch',
        `/v1/billing/receipts/${r2}/assign-partner`,
      )
        .send({ customer_id: alice, company_id: companyA })
        .expect(statusWithBody(200));

      expect(res.body).toMatchObject({
        statusCode: 200,
        message: 'Receipt linked to customer and company successfully',
        data: {
          receipt_id: r2,
          invoice_number: 'INV-2',
          customer_id: alice,
          company_id: companyA,
          grand_total: 60,
          customer: { id: alice, name: 'Alice' },
          company: { id: companyA },
        },
      });

      expect(await receiptRow(r2)).toMatchObject({
        customer_id: alice,
        supplier_id: null,
        company_id: companyA,
      });
      const [audit] = await auditRows(r2, 'PARTNER_ASSIGNED');
      expect(audit).toMatchObject({
        user_id: tenantA.userId,
        role: 'merchant_admin',
        metadata: {
          customer_id: alice,
          company_id: companyA,
          previous_customer_id: null,
          previous_company_id: null,
        },
      });

      // r3 (orden de alice) pasa a bob: el enlace explícito manda sobre el cliente de la orden.
      await api('patch', `/v1/billing/receipts/${r3}/assign-partner`)
        .send({ customer_id: bob, company_id: companyA })
        .expect(statusWithBody(200));
    });

    it('answers 404 for an unknown customer_id or company_id', async () => {
      const unknownCustomer = await api(
        'patch',
        `/v1/billing/receipts/${r1}/assign-partner`,
      )
        .send({ customer_id: 999999, company_id: companyA })
        .expect(statusWithBody(404));
      expect(unknownCustomer.body.message).toBe(
        'Customer with ID 999999 not found',
      );

      const unknownCompany = await api(
        'patch',
        `/v1/billing/receipts/${r1}/assign-partner`,
      )
        .send({ customer_id: alice, company_id: 999999 })
        .expect(statusWithBody(404));
      expect(unknownCompany.body.message).toBe(
        'Company with ID 999999 not found',
      );

      await api('patch', `/v1/billing/receipts/999999/assign-partner`)
        .send({ customer_id: alice, company_id: companyA })
        .expect(statusWithBody(404));
    });

    it("answers 403 for another merchant's customer or company", async () => {
      const otherCustomer = await api(
        'patch',
        `/v1/billing/receipts/${r1}/assign-partner`,
      )
        .send({ customer_id: carol, company_id: companyA })
        .expect(statusWithBody(403));
      expect(otherCustomer.body.message).toBe(
        'Customer does not belong to the same company as the receipt',
      );

      const otherCompany = await api(
        'patch',
        `/v1/billing/receipts/${r1}/assign-partner`,
      )
        .send({ customer_id: alice, company_id: companyB })
        .expect(statusWithBody(403));
      expect(otherCompany.body.message).toBe(
        'Company does not belong to the merchant of the receipt',
      );

      expect(await receiptRow(r1)).toMatchObject({
        customer_id: null,
        company_id: null,
      });
      expect(await auditRows(r1, 'PARTNER_ASSIGNED')).toHaveLength(0);
    });

    it('answers 400 for a malformed body', async () => {
      for (const body of [
        { customer_id: 'abc', company_id: companyA },
        { customer_id: alice },
        { customer_id: 0, company_id: companyA },
        { customer_id: alice, company_id: companyA, supplier_id: 1 },
      ]) {
        await api('patch', `/v1/billing/receipts/${r1}/assign-partner`)
          .send(body)
          .expect(statusWithBody(400));
      }
      expect(await receiptRow(r1)).toMatchObject({
        customer_id: null,
        company_id: null,
      });
    });

    it('answers 403 for a fiscally locked receipt and keeps it unchanged', async () => {
      const res = await api(
        'patch',
        `/v1/billing/receipts/${r4}/assign-partner`,
      )
        .send({ customer_id: bob, company_id: companyA })
        .expect(statusWithBody(403));
      expect(res.body.message).toBe(FISCAL_LOCK_MESSAGE);

      expect(await receiptRow(r4)).toMatchObject({
        customer_id: null,
        company_id: null,
      });
      expect(await auditRows(r4, 'PARTNER_ASSIGNED')).toHaveLength(0);
    });
  });

  describe('Historia 11 — GET /api/v1/billing/partners/:customer_id/statement', () => {
    it("returns only the customer's invoices with invoice and payment amounts plus adjustment notes", async () => {
      const data = await statement(alice);

      expect(data.customer).toMatchObject({ id: alice, name: 'Alice' });
      // r1 y r4 por la orden de alice, r2 por el enlace explícito; r3 (asignado a bob) y r5
      // (de dave) no aparecen.
      expect(data.invoices.map((invoice) => invoice.receipt_id)).toEqual([
        r1,
        r2,
        r4,
      ]);
      expect(data.invoices).toEqual([
        expect.objectContaining({
          receipt_id: r1,
          link_source: 'order',
          grand_total: 119,
          credited_total: 0,
          debited_total: 0,
          net_total: 119,
          paid_amount: 50,
          balance_due: 69,
        }),
        expect.objectContaining({
          receipt_id: r2,
          link_source: 'receipt',
          grand_total: 60,
          net_total: 60,
          paid_amount: 60,
          balance_due: 0,
        }),
        expect.objectContaining({
          receipt_id: r4,
          link_source: 'order',
          grand_total: 80,
          credited_total: 20,
          debited_total: 5,
          net_total: 65,
          paid_amount: 80,
          balance_due: 0,
        }),
      ]);
      expect(
        data.adjustment_notes.map((note) => [
          note.receipt_id,
          note.note_type,
          note.signed_amount,
        ]),
      ).toEqual([
        [r4, 'CREDIT_NOTE', -20],
        [r4, 'DEBIT_NOTE', 5],
      ]);
      expect(data.summary).toEqual({
        invoices_count: 3,
        adjustment_notes_count: 2,
        total_invoiced: 259,
        total_credits: 20,
        total_debits: 5,
        net_billed: 244,
        total_paid: 190,
        outstanding_balance: 69,
      });
    });

    it('filters by customer: bob only sees the receipt assigned to him, dave only his own', async () => {
      const bobs = await statement(bob);
      expect(bobs.invoices.map((invoice) => invoice.receipt_id)).toEqual([r3]);
      expect(bobs.summary).toMatchObject({
        invoices_count: 1,
        adjustment_notes_count: 0,
        total_invoiced: 35,
        total_paid: 0,
        outstanding_balance: 35,
      });

      const daves = await statement(dave);
      expect(daves.invoices.map((invoice) => invoice.receipt_id)).toEqual([r5]);
    });

    it('applies the date range', async () => {
      const data = await statement(
        alice,
        '?dateFrom=2026-11-02&dateTo=2026-11-03',
      );
      expect(data.invoices.map((invoice) => invoice.receipt_id)).toEqual([r2]);
      expect(data.adjustment_notes).toEqual([]);
    });

    it('answers 404 for an unknown customer and 403 for a customer of another company', async () => {
      await api('get', '/v1/billing/partners/999999/statement').expect(
        statusWithBody(404),
      );
      await api('get', `/v1/billing/partners/${carol}/statement`).expect(
        statusWithBody(403),
      );
      await api(
        'get',
        `/v1/billing/partners/${alice}/statement`,
        tenantB,
      ).expect(statusWithBody(403));
    });
  });

  describe('Historia 12 — POST /api/v1/billing/receipts/:id/apply-loyalty', () => {
    const applyLoyalty = (receiptId: number, body: Record<string, unknown>) =>
      api('post', `/v1/billing/receipts/${receiptId}/apply-loyalty`).send(body);

    /** El recibo 5, el saldo de dave y el cupón siguen como estaban. */
    const expectUntouched = async (expected: {
      points: number;
      receipt: Partial<ReceiptRow>;
    }) => {
      expect(await pointsOf(daveLoyalty)).toBe(expected.points);
      expect(await coupon('WELCOME10')).toMatchObject({
        status: 'ACTIVE',
        order_id: null,
        redeemed_at: null,
      });
      expect(await receiptRow(r5)).toMatchObject(expected.receipt);
      expect(await ledger(daveLoyalty)).toEqual([]);
      expect(await auditRows(r5, 'LOYALTY_APPLIED')).toHaveLength(0);
    };
    const initialReceipt = {
      subtotal: '100.00',
      total_tax: '19.00',
      total_discount: '0.00',
      loyalty_discount: '0.00',
      grand_total: '119.00',
    };

    it('insufficient points → 400 with the message and no writes at all', async () => {
      const res = await applyLoyalty(r5, {
        loyalty_customer_id: daveLoyalty,
        coupon_code: 'WELCOME10',
        points_to_redeem: 5000,
      }).expect(statusWithBody(400));
      expect(res.body.message).toBe(
        'Insufficient loyalty points balance: 1200 points available, 5000 requested',
      );

      await expectUntouched({ points: 1200, receipt: initialReceipt });
    });

    it('invalid coupons: expired or already redeemed → 400, unknown code → 404', async () => {
      const expired = await applyLoyalty(r5, {
        loyalty_customer_id: daveLoyalty,
        coupon_code: 'OLD5',
      }).expect(statusWithBody(400));
      expect(expired.body.message).toMatch(
        /^Coupon OLD5 expired on 2020-01-01/,
      );

      const used = await applyLoyalty(r5, {
        loyalty_customer_id: daveLoyalty,
        coupon_code: 'USED5',
      }).expect(statusWithBody(400));
      expect(used.body.message).toBe(
        'Coupon USED5 is REDEEMED and cannot be applied',
      );

      const unknown = await applyLoyalty(r5, {
        loyalty_customer_id: daveLoyalty,
        coupon_code: 'NOPE',
      }).expect(statusWithBody(404));
      expect(unknown.body.message).toBe('Coupon NOPE not found');

      // Cuerpo mal formado y nada que aplicar.
      await applyLoyalty(r5, {
        loyalty_customer_id: daveLoyalty,
        points_to_redeem: -5,
      }).expect(statusWithBody(400));
      await applyLoyalty(r5, { loyalty_customer_id: daveLoyalty }).expect(
        statusWithBody(400),
      );

      await expectUntouched({ points: 1200, receipt: initialReceipt });
    });

    it('a loyalty customer that is not the receipt customer → 400', async () => {
      // dave canjeando sobre la factura de alice.
      const res = await applyLoyalty(r1, {
        loyalty_customer_id: daveLoyalty,
        points_to_redeem: 100,
      }).expect(statusWithBody(400));
      expect(res.body.message).toBe(
        'Receipt customer does not match loyalty customer',
      );
      expect(await pointsOf(daveLoyalty)).toBe(1200);
    });

    it('fiscally locked receipt → 403 and nothing is redeemed', async () => {
      const res = await applyLoyalty(r4, {
        loyalty_customer_id: daveLoyalty,
        coupon_code: 'WELCOME10',
        points_to_redeem: 100,
      }).expect(statusWithBody(403));
      expect(res.body.message).toBe(FISCAL_LOCK_MESSAGE);

      expect(await receiptRow(r4)).toMatchObject({
        total_discount: '0.00',
        loyalty_discount: '0.00',
        grand_total: '80.00',
      });
      await expectUntouched({ points: 1200, receipt: initialReceipt });
    });

    it('is atomic: a failure while writing the ledger rolls back the receipt, the balance and the coupon', async () => {
      // Falla real de base de datos en el último paso de la transacción (asiento del ledger).
      await sql(
        `CREATE FUNCTION e2e_fail_ledger() RETURNS trigger AS $$
         BEGIN RAISE EXCEPTION 'e2e: ledger unavailable'; END $$ LANGUAGE plpgsql`,
      );
      await sql(
        `CREATE TRIGGER e2e_fail_ledger BEFORE INSERT ON loyalty_point_transactions
         FOR EACH ROW EXECUTE FUNCTION e2e_fail_ledger()`,
      );
      // El 500 esperado no ensucia la salida; sí se comprueba que lo causó el trigger.
      const errorLog = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      try {
        await applyLoyalty(r5, {
          loyalty_customer_id: daveLoyalty,
          coupon_code: 'WELCOME10',
          points_to_redeem: 500,
        }).expect(statusWithBody(500));
        expect(errorLog).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'e2e: ledger unavailable' }),
        );
      } finally {
        errorLog.mockRestore();
        await sql(`DROP TRIGGER e2e_fail_ledger ON loyalty_point_transactions`);
        await sql(`DROP FUNCTION e2e_fail_ledger()`);
      }

      await expectUntouched({ points: 1200, receipt: initialReceipt });
    });

    it('coupon + points: updates total_discount, loyalty_discount and grand_total, deducts the points and redeems the coupon', async () => {
      const res = await applyLoyalty(r5, {
        loyalty_customer_id: daveLoyalty,
        coupon_code: 'WELCOME10',
        points_to_redeem: 500,
      }).expect(statusWithBody(200));

      // 10.00 del cupón + 500 puntos ÷ 100 = 5.00 → 15.00 de descuento; 119.00 − 15.00 = 104.00.
      expect(res.body).toMatchObject({
        statusCode: 200,
        message: 'Loyalty rewards applied successfully',
        data: {
          receipt_id: r5,
          loyalty_customer_id: daveLoyalty,
          subtotal: 100,
          total_tax: 19,
          total_discount: 15,
          loyalty_discount: 15,
          grand_total: 104,
          previous_total_discount: 0,
          previous_grand_total: 119,
          discount_applied: 15,
          coupon: {
            code: 'WELCOME10',
            discount_value: 10,
            discount_applied: 10,
          },
          points: {
            points_redeemed: 500,
            discount_applied: 5,
            balance_before: 1200,
            balance_after: 700,
            available_after: 700,
          },
        },
      });

      expect(await receiptRow(r5)).toMatchObject({
        subtotal: '100.00',
        total_tax: '19.00',
        total_discount: '15.00',
        loyalty_discount: '15.00',
        grand_total: '104.00',
      });
      expect(await pointsOf(daveLoyalty)).toBe(700);
      const entries = await ledger(daveLoyalty);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ source: 'REDEMPTION' });
      expect(Number(entries[0].points)).toBe(-500);
      expect(Number(entries[0].order_id)).toBe(order5);
      const redeemed = await coupon('WELCOME10');
      expect(redeemed.status).toBe('REDEEMED');
      expect(Number(redeemed.order_id)).toBe(order5);
      expect(redeemed.redeemed_at).not.toBeNull();

      const [audit] = await auditRows(r5, 'LOYALTY_APPLIED');
      expect(audit).toMatchObject({
        user_id: tenantA.userId,
        previous_values: { total_discount: 0, grand_total: 119 },
        new_values: { total_discount: 15, grand_total: 104 },
        metadata: {
          coupon_code: 'WELCOME10',
          points_redeemed: 500,
          points_balance_before: 1200,
          points_balance_after: 700,
        },
      });

      // La API de recibos expone el descuento de lealtad.
      const receipt = await api('get', `/receipts/${r5}`).expect(
        statusWithBody(200),
      );
      expect(receipt.body.data).toMatchObject({
        total_discount: 15,
        loyalty_discount: 15,
        grand_total: 104,
      });
    });

    it('the redeemed coupon cannot be reused and further points accumulate on the receipt', async () => {
      const reuse = await applyLoyalty(r5, {
        loyalty_customer_id: daveLoyalty,
        coupon_code: 'WELCOME10',
      }).expect(statusWithBody(400));
      expect(reuse.body.message).toBe(
        'Coupon WELCOME10 is REDEEMED and cannot be applied',
      );

      const res = await applyLoyalty(r5, {
        loyalty_customer_id: daveLoyalty,
        points_to_redeem: 300,
      }).expect(statusWithBody(200));
      expect(res.body.data).toMatchObject({
        total_discount: 18,
        loyalty_discount: 18,
        grand_total: 101,
        discount_applied: 3,
        coupon: null,
        points: { balance_before: 700, balance_after: 400 },
      });
      expect(await receiptRow(r5)).toMatchObject({
        total_discount: '18.00',
        loyalty_discount: '18.00',
        grand_total: '101.00',
      });
      expect(await pointsOf(daveLoyalty)).toBe(400);
      expect(
        (await ledger(daveLoyalty)).map((entry) => Number(entry.points)),
      ).toEqual([-500, -300]);

      // Ahora el saldo (400) no alcanza para 500 puntos: 400 y nada cambia.
      const insufficient = await applyLoyalty(r5, {
        loyalty_customer_id: daveLoyalty,
        points_to_redeem: 500,
      }).expect(statusWithBody(400));
      expect(insufficient.body.message).toBe(
        'Insufficient loyalty points balance: 400 points available, 500 requested',
      );
      expect(await pointsOf(daveLoyalty)).toBe(400);
      expect(await receiptRow(r5)).toMatchObject({ grand_total: '101.00' });
    });
  });
});
