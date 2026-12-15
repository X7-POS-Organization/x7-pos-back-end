import * as request from 'supertest';
import { App } from 'supertest/types';
import { createE2eApp, E2eApp } from './app';
import { registerTenant, statusWithBody, Tenant } from './fixtures';

interface PayrollRunRow {
  id: number;
  status: string;
}

interface DisbursementRow {
  id: number;
  payroll_run_id: number;
  generated_by_user_id: number;
  bank_routing_format: string;
  entry_count: number;
  total_amount: string;
  status: string;
}

describe('Payroll ACH Disbursement File Export (e2e)', () => {
  let e2e: E2eApp;
  let server: App;
  let tenantA: Tenant;
  let tenantB: Tenant;
  let companyA: number;
  let collaboratorA: number;

  const auth = (tenant: Tenant) => ({
    Authorization: `Bearer ${tenant.token}`,
  });

  const sql = <T = Record<string, unknown>>(
    query: string,
    params?: unknown[],
  ) => e2e.dataSource.query<T>(query, params);

  const seedRunWithEntry = async (status: string, netTotal = 1250.5) => {
    const [run] = await sql<{ id: number }[]>(
      `INSERT INTO payroll_runs (company_id, merchant_id, period_start, period_end, status)
       VALUES ($1, $2, '2026-01-01', '2026-01-15', $3)
       RETURNING id`,
      [companyA, tenantA.merchantId, status],
    );
    const runId = Number(run.id);

    await sql(
      `INSERT INTO payroll_entries
        (payroll_run_id, collaborator_id, base_pay, overtime_pay, tips_amount, gross_total, tax_total, net_total)
       VALUES ($1, $2, $3, 0, 0, $3, 0, $3)`,
      [runId, collaboratorA, netTotal],
    );

    return runId;
  };

  beforeAll(async () => {
    e2e = await createE2eApp();
    server = e2e.app.getHttpServer();

    tenantA = await registerTenant(e2e.app, e2e.planId, 'payroll-ach-a');
    tenantB = await registerTenant(e2e.app, e2e.planId, 'payroll-ach-b');

    const [mA] = await sql<{ companyId: number }[]>(
      `SELECT "companyId" FROM merchant WHERE id = $1`,
      [tenantA.merchantId],
    );
    companyA = Number(mA.companyId);

    const [colA] = await sql<{ id: number }[]>(
      `INSERT INTO collaborator (user_id, merchant_id, name, "employeeId", role, status)
       VALUES ($1, $2, 'Finance Employee', 'EMP-501', 'manager', 'active')
       RETURNING id`,
      [tenantA.userId, tenantA.merchantId],
    );
    collaboratorA = Number(colA.id);
  });

  afterAll(async () => {
    await e2e?.app.close();
  });

  it('rejects non-APPROVED payroll runs with 403 Forbidden (Approval State Guard)', async () => {
    const draftRunId = await seedRunWithEntry('draft');
    const calcRunId = await seedRunWithEntry('calculated');

    await request(server)
      .post('/api/v1/payroll/disbursements/ach-file')
      .set(auth(tenantA))
      .send({ payroll_run_id: draftRunId, bank_routing_format: 'NACHA' })
      .expect(statusWithBody(403));

    await request(server)
      .post('/api/v1/payroll/disbursements/ach-file')
      .set(auth(tenantA))
      .send({ payroll_run_id: calcRunId, bank_routing_format: 'CSV' })
      .expect(statusWithBody(403));
  });

  it('exports NACHA file stream, tracks disbursement, transitions run to PAID, and blocks re-export (403)', async () => {
    const runId = await seedRunWithEntry('approved', 1250.5);

    const res = await request(server)
      .post('/api/v1/payroll/disbursements/ach-file')
      .set(auth(tenantA))
      .send({ payroll_run_id: runId, bank_routing_format: 'NACHA' })
      .expect(201);

    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.headers['content-disposition']).toMatch(
      new RegExp(
        `attachment; filename="payroll-run-${runId}-nacha-\\d{8}\\.ach"`,
      ),
    );
    expect(res.headers['x-payroll-run-status']).toBe('paid');
    expect(res.headers['x-total-amount']).toBe('1250.50');

    const lines = res.text.split('\r\n').filter((l) => l.length > 0);
    expect(lines.length % 10).toBe(0);
    for (const line of lines) {
      expect(line).toHaveLength(94);
    }

    // Verify PayrollRun status transitioned to PAID
    const [runRow] = await sql<PayrollRunRow[]>(
      `SELECT id, status FROM payroll_runs WHERE id = $1`,
      [runId],
    );
    expect(runRow.status).toBe('paid');

    // Verify disbursement tracking log persisted
    const [disb] = await sql<DisbursementRow[]>(
      `SELECT * FROM payroll_disbursements WHERE payroll_run_id = $1`,
      [runId],
    );
    expect(disb).toBeDefined();
    expect(Number(disb.generated_by_user_id)).toBe(tenantA.userId);
    expect(disb.bank_routing_format).toBe('NACHA');
    expect(Number(disb.total_amount)).toBe(1250.5);

    // Re-running on now-PAID run is blocked by Approval State Guard (403)
    await request(server)
      .post('/api/v1/payroll/disbursements/ach-file')
      .set(auth(tenantA))
      .send({ payroll_run_id: runId, bank_routing_format: 'NACHA' })
      .expect(statusWithBody(403));
  });

  it('exports CSV and ISO20022 streams on approved runs and blocks invalid format (400) / cross-tenant (403)', async () => {
    const csvRunId = await seedRunWithEntry('approved', 800);
    const csvRes = await request(server)
      .post('/api/v1/payroll/disbursements/ach-file')
      .set(auth(tenantA))
      .send({ payroll_run_id: csvRunId, bank_routing_format: 'CSV' })
      .expect(201);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('Finance Employee');
    expect(csvRes.text).toContain('800.00');

    const xmlRunId = await seedRunWithEntry('approved', 950.25);
    const xmlRes = await request(server)
      .post('/api/v1/payroll/disbursements/ach-file')
      .set(auth(tenantA))
      .send({ payroll_run_id: xmlRunId, bank_routing_format: 'ISO20022' })
      .expect(201);
    expect(xmlRes.headers['content-type']).toContain('application/xml');
    expect(xmlRes.text).toContain('<CtrlSum>950.25</CtrlSum>');
    expect(xmlRes.text).toContain('<Nm>Finance Employee</Nm>');

    const otherRunId = await seedRunWithEntry('approved', 500);
    await request(server)
      .post('/api/v1/payroll/disbursements/ach-file')
      .set(auth(tenantA))
      .send({ payroll_run_id: otherRunId, bank_routing_format: 'INVALID' })
      .expect(statusWithBody(400));

    await request(server)
      .post('/api/v1/payroll/disbursements/ach-file')
      .set(auth(tenantB))
      .send({ payroll_run_id: otherRunId, bank_routing_format: 'NACHA' })
      .expect(statusWithBody(403));
  });
});
