import { afterEach, expect, it, vi } from 'vitest';
import Lead from '../lead.model.js';
import { getLeadStats } from '../lead.service.js';

afterEach(() => vi.restoreAllMocks());

it('counts stages with the same filters as the list, ignoring assignee and paging', async () => {
  const aggregate = vi.spyOn(Lead, 'aggregate').mockResolvedValue([{ _id: 'won', count: 2 }]);

  const stats = await getLeadStats({ search: 'asha', brand: 'aghori', source: 'referral', assignedTo: 'u1', page: 2 });

  for (const [[{ $match }]] of aggregate.mock.calls) {
    expect($match).toMatchObject({ isDeleted: false, brand: 'aghori', source: 'referral' });
    expect($match.$or).toHaveLength(5);
    expect($match).not.toHaveProperty('assignedTo');
  }
  expect(stats).toMatchObject({ won: 2, total: 2 });
});

it('counts every live lead without filters', async () => {
  const aggregate = vi.spyOn(Lead, 'aggregate').mockResolvedValue([]);

  await getLeadStats();

  expect(aggregate.mock.calls[0][0][0].$match).toEqual({ isDeleted: false });
});
