import {
  aggregateTipsByCollaborator,
  resolvePeriodTimestampBounds,
} from './payroll-tips-sync.aggregator';

describe('payroll-tips-sync.aggregator', () => {
  describe('resolvePeriodTimestampBounds', () => {
    it('computes inclusive UTC start and exclusive next-day end timestamps', () => {
      const bounds = resolvePeriodTimestampBounds(
        new Date('2026-01-01T00:00:00.000Z'),
        '2026-01-15',
      );

      expect(bounds.periodStartDate).toBe('2026-01-01');
      expect(bounds.periodEndDate).toBe('2026-01-15');
      expect(bounds.periodStartUtc.toISOString()).toBe(
        '2026-01-01T00:00:00.000Z',
      );
      expect(bounds.periodEndExclusiveUtc.toISOString()).toBe(
        '2026-01-16T00:00:00.000Z',
      );
    });
  });

  describe('aggregateTipsByCollaborator', () => {
    it('groups and sums allocations and settlements by numeric collaborator_id', () => {
      const result = aggregateTipsByCollaborator({
        allocations: [
          { collaborator_id: '20', amount: '15.25' },
          { collaborator_id: 20, amount: 10.5 },
          { collaborator_id: '10', amount: '40.00' },
        ],
        settlements: [
          { collaborator_id: '20', total_amount: '50.00' },
          { collaborator_id: 30, total_amount: 120.75 },
        ],
      });

      expect(Array.from(result.keys())).toEqual([10, 20, 30]);
      expect(result.get(10)).toEqual({
        collaborator_id: 10,
        allocations_amount: 40,
        settlements_amount: 0,
        total_tips_amount: 40,
      });
      expect(result.get(20)).toEqual({
        collaborator_id: 20,
        allocations_amount: 25.75,
        settlements_amount: 50,
        total_tips_amount: 75.75,
      });
      expect(result.get(30)).toEqual({
        collaborator_id: 30,
        allocations_amount: 0,
        settlements_amount: 120.75,
        total_tips_amount: 120.75,
      });
    });

    it('ignores zero or non-positive amounts and respects roundingPrecision', () => {
      const result = aggregateTipsByCollaborator({
        allocations: [
          { collaborator_id: 1, amount: 0 },
          { collaborator_id: 2, amount: -5 },
          { collaborator_id: 3, amount: 12.6 },
        ],
        settlements: [{ collaborator_id: 3, total_amount: 7.4 }],
        roundingPrecision: 0,
      });

      expect(result.size).toBe(1);
      expect(result.get(3)).toEqual({
        collaborator_id: 3,
        allocations_amount: 13,
        settlements_amount: 7,
        total_tips_amount: 20,
      });
    });
  });
});
