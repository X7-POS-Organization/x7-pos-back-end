import * as request from 'supertest';
import { App } from 'supertest/types';
import { createE2eApp, E2eApp } from './app';
import { registerTenant, statusWithBody, Tenant } from './fixtures';

interface PayrollEntryRow {
  id: number;
  collaborator_id: number;
  tips_amount: string;
  gross_total: string;
  net_total: string;
}

interface AuditLogRow {
  id: number;
  payroll_run_id: number;
  merchant_id: number;
  shift_id: number | null;
  executed_by_user_id: number;
  override_existing: boolean;
  entries_updated_count: number;
  entries_skipped_count: number;
  total_tips_synced: string;
  executed_at: Date;
}

describe('Payroll Tips Sync (e2e)', () => {
  let e2e: E2eApp;
  let server: App;
  let tenantA: Tenant;
  let tenantB: Tenant;
  let companyA: number;
  let collaborator1: number;
  let collaborator2: number;
  let shift1: number;
  let shift2: number;
  let shiftOutOfPeriod: number;
  let payrollRunA: number;

  const auth = (tenant: Tenant) => ({
    Authorization: `Bearer ${tenant.token}`,
  });

  const sql = <T = Record<string, unknown>>(
    query: string,
    params?: unknown[],
  ) => e2e.dataSource.query<T>(query, params);

  beforeAll(async () => {
    e2e = await createE2eApp();
    server = e2e.app.getHttpServer();

    tenantA = await registerTenant(e2e.app, e2e.planId, 'payroll-tips-a');
    tenantB = await registerTenant(e2e.app, e2e.planId, 'payroll-tips-b');

    const [mA] = await sql<{ companyId: number }[]>(
      `SELECT "companyId" FROM merchant WHERE id = $1`,
      [tenantA.merchantId],
    );
    companyA = Number(mA.companyId);

    // Create two collaborators in Tenant A (second needs its own user)
    const [col1] = await sql<{ id: number }[]>(
      `INSERT INTO collaborator (user_id, merchant_id, name, role, status)
       VALUES ($1, $2, 'Waiter One', 'waiter', 'active')
       RETURNING id`,
      [tenantA.userId, tenantA.merchantId],
    );
    collaborator1 = Number(col1.id);

    const [user2] = await sql<{ id: number }[]>(
      `INSERT INTO users (username, password, email, role, scope, "isActive", "merchantId")
       VALUES ('waiter2-tips', 'hashed', 'waiter2@payroll-tips-a.example.com', 'merchant_user', 'merchant_web', true, $1)
       RETURNING id`,
      [tenantA.merchantId],
    );
    const [col2] = await sql<{ id: number }[]>(
      `INSERT INTO collaborator (user_id, merchant_id, name, role, status)
       VALUES ($1, $2, 'Waiter Two', 'waiter', 'active')
       RETURNING id`,
      [Number(user2.id), tenantA.merchantId],
    );
    collaborator2 = Number(col2.id);

    // Create shifts (2 in period, 1 outside period)
    const [s1] = await sql<{ id: number }[]>(
      `INSERT INTO shift ("merchantId", "startTime", "endTime", role, status)
       VALUES ($1, '2026-01-05T08:00:00Z', '2026-01-05T16:00:00Z', 'waiter', 'completed')
       RETURNING id`,
      [tenantA.merchantId],
    );
    shift1 = Number(s1.id);

    const [s2] = await sql<{ id: number }[]>(
      `INSERT INTO shift ("merchantId", "startTime", "endTime", role, status)
       VALUES ($1, '2026-01-06T08:00:00Z', '2026-01-06T16:00:00Z', 'waiter', 'completed')
       RETURNING id`,
      [tenantA.merchantId],
    );
    shift2 = Number(s2.id);

    const [sOut] = await sql<{ id: number }[]>(
      `INSERT INTO shift ("merchantId", "startTime", "endTime", role, status)
       VALUES ($1, '2026-02-10T08:00:00Z', '2026-02-10T16:00:00Z', 'waiter', 'completed')
       RETURNING id`,
      [tenantA.merchantId],
    );
    shiftOutOfPeriod = Number(sOut.id);

    // Create customer + order + active tip so we can attach TipAllocation rows
    const [customer] = await sql<{ id: number }[]>(
      `INSERT INTO customer (name, email, phone, address, city, state, country, "merchantId", "companyId")
       VALUES ('Tip Guest', 'guest@tips.test', '555-0100', '1 St', 'Miami', 'FL', 'US', $1, $2)
       RETURNING id`,
      [tenantA.merchantId, companyA],
    );
    const [order] = await sql<{ id: number }[]>(
      `INSERT INTO orders (merchant_id, collaborator_id, type, status, customer_id, order_number, subtotal, total, paid_total, balance_due, is_paid)
       VALUES ($1, $2, 'dine_in', 'paid', $3, 'TIP-ORD-1', 100, 100, 100, 0, true)
       RETURNING id`,
      [tenantA.merchantId, collaborator1, Number(customer.id)],
    );
    const [activeTip] = await sql<{ id: number }[]>(
      `INSERT INTO tips (company_id, merchant_id, order_id, amount, method, status, record_status)
       VALUES ($1, $2, $3, 100.00, 'card', 'allocated', 'active')
       RETURNING id`,
      [companyA, tenantA.merchantId, Number(order.id)],
    );

    // Active allocations: collab1 = $30 on shift1, collab2 = $25 on shift2
    await sql(
      `INSERT INTO tip_allocations (tip_id, collaborator_id, shift_id, role, percentage, amount, record_status)
       VALUES ($1, $2, $3, 'waiter', 50, 30.00, 'active'),
              ($1, $4, $5, 'waiter', 50, 25.00, 'active'),
              ($1, $2, $3, 'waiter', 10, 99.00, 'deleted')`,
      [Number(activeTip.id), collaborator1, shift1, collaborator2, shift2],
    );

    // Settlements:
    // - collab1 payroll settlement on shift1 = $45.00 (INCLUDED -> collab1 total = $75.00)
    // - collab1 cash settlement on shift1 = $20.00 (EXCLUDED - already paid in cash)
    // - collab1 cancelled settlement on shift1 = $50.00 (EXCLUDED)
    // - collab2 payroll settlement on shiftOutOfPeriod = $80.00 (EXCLUDED - outside period)
    await sql(
      `INSERT INTO tip_settlements (company_id, merchant_id, collaborator_id, shift_id, total_amount, settlement_method, status)
       VALUES ($1, $2, $3, $4, 45.00, 'payroll', 'liquidated'),
              ($1, $2, $3, $4, 20.00, 'cash', 'liquidated'),
              ($1, $2, $3, $4, 50.00, 'payroll', 'cancelled'),
              ($1, $2, $5, $6, 80.00, 'payroll', 'liquidated')`,
      [
        companyA,
        tenantA.merchantId,
        collaborator1,
        shift1,
        collaborator2,
        shiftOutOfPeriod,
      ],
    );

    // Payroll run for Jan 1 - Jan 15, 2026 with entries for both collaborators
    const [run] = await sql<{ id: number }[]>(
      `INSERT INTO payroll_runs (company_id, merchant_id, period_start, period_end, status)
       VALUES ($1, $2, '2026-01-01', '2026-01-15', 'draft')
       RETURNING id`,
      [companyA, tenantA.merchantId],
    );
    payrollRunA = Number(run.id);

    // collab1 starts with tips_amount = 0; collab2 starts with manual tips_amount = 10
    await sql(
      `INSERT INTO payroll_entries (payroll_run_id, collaborator_id, base_pay, tips_amount, gross_total, net_total)
       VALUES ($1, $2, 500.00, 0.00, 500.00, 500.00),
              ($1, $3, 400.00, 10.00, 410.00, 410.00)`,
      [payrollRunA, collaborator1, collaborator2],
    );
  });

  afterAll(async () => {
    await e2e?.app.close();
  });

  it('syncs tips without overwriting existing manual tips (override_existing=false) and logs audit trail', async () => {
    const res = await request(server)
      .post('/api/v1/payroll/tips/sync')
      .set(auth(tenantA))
      .send({ payroll_run_id: payrollRunA })
      .expect(statusWithBody(201));

    expect(res.body.data.updated_entries).toHaveLength(1);
    expect(res.body.data.updated_entries[0]).toMatchObject({
      collaborator_id: collaborator1,
      tips_amount: 75, // $30 allocation + $45 payroll settlement
      gross_total: 575,
      net_total: 575,
    });
    expect(res.body.data.skipped_entries).toHaveLength(1);
    expect(res.body.data.skipped_entries[0]).toMatchObject({
      collaborator_id: collaborator2,
      existing_tips_amount: 10,
      aggregated_tips_amount: 25,
    });

    // Verify audit log row persisted in database with actor user ID and timestamp
    const [audit] = await sql<AuditLogRow[]>(
      `SELECT * FROM payroll_tip_sync_logs WHERE id = $1`,
      [res.body.data.audit.audit_log_id],
    );
    expect(audit).toBeDefined();
    expect(Number(audit.executed_by_user_id)).toBe(tenantA.userId);
    expect(Number(audit.entries_updated_count)).toBe(1);
    expect(Number(audit.entries_skipped_count)).toBe(1);
    expect(Number(audit.total_tips_synced)).toBe(75);
    expect(audit.executed_at).toBeTruthy();
  });

  it('overwrites existing manual tips when override_existing=true', async () => {
    const res = await request(server)
      .post('/api/v1/payroll/tips/sync')
      .set(auth(tenantA))
      .send({ payroll_run_id: payrollRunA, override_existing: true })
      .expect(statusWithBody(201));

    expect(res.body.data.updated_entries).toHaveLength(2);
    expect(res.body.data.skipped_entries).toHaveLength(0);

    const rows = await sql<PayrollEntryRow[]>(
      `SELECT id, collaborator_id, tips_amount, gross_total, net_total
       FROM payroll_entries
       WHERE payroll_run_id = $1 AND deleted_at IS NULL
       ORDER BY collaborator_id ASC`,
      [payrollRunA],
    );
    expect(Number(rows[0].tips_amount)).toBe(75);
    expect(Number(rows[1].tips_amount)).toBe(25);
    expect(Number(rows[1].gross_total)).toBe(425);
  });

  it('rejects out-of-period shift_id (400) and cross-merchant access (403)', async () => {
    await request(server)
      .post('/api/v1/payroll/tips/sync')
      .set(auth(tenantA))
      .send({ payroll_run_id: payrollRunA, shift_id: shiftOutOfPeriod })
      .expect(statusWithBody(400));

    await request(server)
      .post('/api/v1/payroll/tips/sync')
      .set(auth(tenantB))
      .send({ payroll_run_id: payrollRunA })
      .expect(statusWithBody(403));
  });
});
