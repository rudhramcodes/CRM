import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as leadRepository from '../lead.repository.js';
import { createLead, getLeadById, restoreLead } from '../lead.service.js';

afterEach(() => vi.restoreAllMocks());
// No other lead holds the phone unless a test says so.
beforeEach(() => vi.spyOn(leadRepository, 'findByPhone').mockResolvedValue(null));

const deleted = () => ({ _id: 'deleted1', isDeleted: true, isRead: true, convertedToClient: 'c1', save: vi.fn() });

describe('deleted lead email', () => {
  it.each([['admin', 'deleted1'], ['super_admin', 'deleted1'], ['team_lead', undefined]])(
    'refuses with "A deleted lead has this email" and shares the id only with admins: %s',
    async (role, id) => {
      vi.spyOn(leadRepository, 'findByEmail').mockResolvedValue(deleted());

      const error = await createLead({ email: 'a@b.test', name: 'Asha' }, { _id: 'u1', role }).catch((e) => e);

      expect(error.statusCode).toBe(409);
      expect(error.message).toBe('A deleted lead has this email');
      expect(error.errors[0].deletedLeadId).toBe(id);
    },
  );
});

describe('opening and restoring a deleted lead', () => {
  it.each([['admin', true], ['team_lead', false]])('%s can open a deleted lead: %s', async (role, can) => {
    const lead = deleted();
    vi.spyOn(leadRepository, 'findById').mockImplementation(async (_id, isDeleted) => (isDeleted ? lead : null));

    const result = await getLeadById('deleted1', { role }).catch((e) => e);

    expect(can ? result : result.statusCode).toBe(can ? lead : 404);
  });

  it('restores by clearing isDeleted', async () => {
    const lead = deleted();
    vi.spyOn(leadRepository, 'findById').mockResolvedValue(lead);

    expect(await restoreLead('deleted1')).toBe(lead);
    expect(lead.isDeleted).toBe(false);
    expect(lead.save).toHaveBeenCalled();
  });

  it('404s when there is no deleted lead with that id', async () => {
    vi.spyOn(leadRepository, 'findById').mockResolvedValue(null);

    expect((await restoreLead('nope').catch((e) => e)).statusCode).toBe(404);
  });
});
