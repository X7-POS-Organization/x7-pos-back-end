import * as request from 'supertest';
import { App } from 'supertest/types';
import { createE2eApp, E2eApp } from './app';
import { registerTenant, statusWithBody, Tenant } from './fixtures';

interface PayrollEntryRow {
  id: number;
  base_pay: string;
  overtime_pay: string;
  double_overtime_pay: string;
  tips_amount: string;
  bonuses: string;
  deductions: string;
  gross_total: string;
  tax_total: string;
  net_total: string;
}

describe('Payroll Time-Sync Convert (e2e)', () => {
  let e2e: E2eApp;
  let server: App;
  let tenantA: Tenant;
  let tenantB: Tenant;
  let companyA: number;
  let companyB: number;
  let collaboratorA: number;
  let collaboratorB: number;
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

    tenantA = await registerTenant(e2e.app, e2e.planId, 'payroll-sync-a');
    tenantB = await registerTenant(e2e.app, e2e.planId, 'payroll-sync-b');

    const [mA] = await sql<{ companyId: number }[]>(
      `SELECT "companyId" FROM merchant WHERE id = $1`,
      [tenantA.merchantId],
    );
    const [mB] = await sql<{ companyId: number }[]>(
      `SELECT "companyId" FROM merchant WHERE id = $1`,
      [tenantB.merchantId],
    );
    companyA = Number(mA.companyId);
    companyB = Number(mB.companyId);

    // Create collaborators for Tenant A and Tenant B
    const [colA] = await sql<{ id: number }[]>(
      `INSERT INTO collaborator (user_id, merchant_id, name, role, status)
       VALUES ($1, $2, 'Alice Chef', 'cook', 'active')
       RETURNING id`,
      [tenantA.userId, tenantA.merchantId],
    );
    collaboratorA = Number(colA.id);

    const [colB] = await sql<{ id: number }[]>(
      `INSERT INTO collaborator (user_id, merchant_id, name, role, status)
       VALUES ($1, $2, 'Bob Waiter', 'waiter', 'active')
       RETURNING id`,
      [tenantB.userId, tenantB.merchantId],
    );
    collaboratorB = Number(colB.id);

    // Active hourly contract for Collaborator A ($20/hr, 1.5x OT, 2.0x double OT)
    await sql(
      `INSERT INTO collaborator_contracts
        (company_id, merchant_id, collaborator_id, contract_type, employment_type, pay_frequency,
         working_hours_per_week, base_salary, hourly_rate, overtime_multiplier, double_overtime_multiplier,
         tips_included_in_payroll, active, start_date)
       VALUES ($1, $2, $3, 'hourly', 'full_time', 'hourly', 40, 0, 20.00, 1.50, 2.00, false, true, '2026-01-01')`,
      [companyA, tenantA.merchantId, collaboratorA],
    );

    // Configure active daily overtime rule for Tenant A (8h threshold, 12h maxHours, 150%)
    await sql(
      `INSERT INTO configuration
        (company_id, merchant_id, "createdAt", "updatedAt", status, name, description,
         "calculationMethod", "thresholdHours", "maxHours", "rateMethod", "rateValue",
         "appliesOnHolidays", "appliesOnWeekends", priority, type)
       VALUES ($1, $2, '2026-01-01', '2026-01-01', 'active', 'Daily OT', 'Daily overtime rule',
         'daily', 8, 12, 'percentage', 150, true, true, 1, 'merchant_overtime_rule')`,
      [companyA, tenantA.merchantId],
    );

    // Target PayrollRun for Jan 1 - Jan 15, 2026
    const [runA] = await sql<{ id: number }[]>(
      `INSERT INTO payroll_runs (company_id, merchant_id, period_start, period_end, status)
       VALUES ($1, $2, '2026-01-01', '2026-01-15', 'draft')
       RETURNING id`,
      [companyA, tenantA.merchantId],
    );
    payrollRunA = Number(runA.id);
  });

  afterAll(async () => {
    await e2e?.app.close();
  });

  const insertTimeEntry = async (params: {
    companyId: number;
    merchantId: number;
    collaboratorId: number;
    clockIn: string;
    clockOut: string | null;
    breakMinutes?: number;
    approved?: boolean;
  }): Promise<number> => {
    const [row] = await sql<{ id: number }[]>(
      `INSERT INTO time_entries
        (company_id, merchant_id, collaborator_id, clock_in, clock_out, break_minutes, approved)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        params.companyId,
        params.merchantId,
        params.collaboratorId,
        params.clockIn,
        params.clockOut,
        params.breakMinutes ?? 0,
        params.approved ?? true,
      ],
    );
    return Number(row.id);
  };

  it('converts verified time entries into a PayrollEntry (201) and enforces 409 Conflict on duplicate conversion', async () => {
    // 14h net shift -> 8h regular ($160), 4h OT ($120), 2h double OT ($80) = $360
    const te1 = await insertTimeEntry({
      companyId: companyA,
      merchantId: tenantA.merchantId,
      collaboratorId: collaboratorA,
      clockIn: '2026-01-05T06:00:00Z',
      clockOut: '2026-01-05T20:30:00Z',
      breakMinutes: 30,
      approved: true,
    });

    const first = await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantA))
      .send({
        payroll_run_id: payrollRunA,
        merchant_id: tenantA.merchantId,
        time_entry_ids: [te1],
      })
      .expect(statusWithBody(201));

    expect(first.body.statusCode).toBe(201);
    expect(first.body.data.processed_time_entry_ids).toEqual([te1]);
    expect(first.body.data.payroll_entries).toHaveLength(1);
    expect(first.body.data.payroll_entries[0]).toMatchObject({
      payroll_run_id: payrollRunA,
      collaborator_id: collaboratorA,
      base_pay: 160,
      overtime_pay: 120,
      double_overtime_pay: 80,
      gross_total: 360,
      net_total: 360,
    });

    // Idempotency Guard: re-converting the same time entry in the same payroll run -> 409 Conflict
    await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantA))
      .send({
        payroll_run_id: payrollRunA,
        merchant_id: tenantA.merchantId,
        time_entry_ids: [te1],
      })
      .expect(statusWithBody(409));

    // Verify DB row was NOT modified by the duplicate attempt
    const [dbEntry] = await sql<PayrollEntryRow[]>(
      `SELECT * FROM payroll_entries WHERE payroll_run_id = $1 AND collaborator_id = $2 AND deleted_at IS NULL`,
      [payrollRunA, collaboratorA],
    );
    expect(Number(dbEntry.base_pay)).toBe(160);
    expect(Number(dbEntry.overtime_pay)).toBe(120);
    expect(Number(dbEntry.double_overtime_pay)).toBe(80);
    expect(Number(dbEntry.gross_total)).toBe(360);

    // Converting a second new verified time entry updates the existing active PayrollEntry
    const te2 = await insertTimeEntry({
      companyId: companyA,
      merchantId: tenantA.merchantId,
      collaboratorId: collaboratorA,
      clockIn: '2026-01-06T08:00:00Z',
      clockOut: '2026-01-06T16:00:00Z', // 8h regular = $160
      breakMinutes: 0,
      approved: true,
    });

    const second = await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantA))
      .send({
        payroll_run_id: payrollRunA,
        merchant_id: tenantA.merchantId,
        time_entry_ids: [te2],
      })
      .expect(statusWithBody(201));

    expect(second.body.data.summary.payroll_entries_updated).toBe(1);
    expect(second.body.data.payroll_entries[0]).toMatchObject({
      base_pay: 320, // 160 + 160
      overtime_pay: 120,
      double_overtime_pay: 80,
      gross_total: 520,
      net_total: 520,
    });
  });

  it('returns 400 Bad Request when mandatory parameters are missing or invalid', async () => {
    await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantA))
      .send({ merchant_id: tenantA.merchantId, time_entry_ids: [1] })
      .expect(statusWithBody(400));

    await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantA))
      .send({ payroll_run_id: payrollRunA, time_entry_ids: [1] })
      .expect(statusWithBody(400));

    await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantA))
      .send({
        payroll_run_id: payrollRunA,
        merchant_id: tenantA.merchantId,
        time_entry_ids: [],
      })
      .expect(statusWithBody(400));
  });

  it('returns 400 Bad Request when time entries do not match the payroll run period, approval, or merchant', async () => {
    const outOfPeriod = await insertTimeEntry({
      companyId: companyA,
      merchantId: tenantA.merchantId,
      collaboratorId: collaboratorA,
      clockIn: '2026-02-10T08:00:00Z',
      clockOut: '2026-02-10T16:00:00Z',
      approved: true,
    });

    await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantA))
      .send({
        payroll_run_id: payrollRunA,
        merchant_id: tenantA.merchantId,
        time_entry_ids: [outOfPeriod],
      })
      .expect(statusWithBody(400));

    const unapproved = await insertTimeEntry({
      companyId: companyA,
      merchantId: tenantA.merchantId,
      collaboratorId: collaboratorA,
      clockIn: '2026-01-07T08:00:00Z',
      clockOut: '2026-01-07T16:00:00Z',
      approved: false,
    });

    await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantA))
      .send({
        payroll_run_id: payrollRunA,
        merchant_id: tenantA.merchantId,
        time_entry_ids: [unapproved],
      })
      .expect(statusWithBody(400));

    const otherMerchantEntry = await insertTimeEntry({
      companyId: companyB,
      merchantId: tenantB.merchantId,
      collaboratorId: collaboratorB,
      clockIn: '2026-01-07T08:00:00Z',
      clockOut: '2026-01-07T16:00:00Z',
      approved: true,
    });

    await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantA))
      .send({
        payroll_run_id: payrollRunA,
        merchant_id: tenantA.merchantId,
        time_entry_ids: [otherMerchantEntry],
      })
      .expect(statusWithBody(400));
  });

  it('returns 403 Forbidden when a merchant admin tries to convert for another merchant', async () => {
    await request(server)
      .post('/api/v1/payroll/time-sync/convert')
      .set(auth(tenantB))
      .send({
        payroll_run_id: payrollRunA,
        merchant_id: tenantA.merchantId,
        time_entry_ids: [1],
      })
      .expect(statusWithBody(403));
  });
});
