import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as leadRepository from '../lead.repository.js';
import * as clientRepository from '../../clients/client.repository.js';
import Invoice from '../../invoices/invoice.model.js';
import Meeting from '../../meetings/meeting.model.js';
import Payment from '../../payments/payment.model.js';
import Project from '../../projects/project.model.js';
import Quotation from '../../quotations/quotation.model.js';
import { removeUnusedClient, restoreLead, updateLead } from '../lead.service.js';

afterEach(() => vi.restoreAllMocks());
// No other lead holds the phone unless a test says so.
beforeEach(() => vi.spyOn(leadRepository, 'findByPhone').mockResolvedValue(null));

const USERS = [Invoice, Meeting, Payment, Project, Quotation];
const lead = { _id: 'l1', convertedToClient: 'c1' };
const client = (over = {}) => ({ _id: 'c1', status: 'inactive', convertedFrom: 'l1', ...over });

describe('removing the unused client of a deleted lead', () => {
  const setup = (c, usedBy) => {
    vi.spyOn(clientRepository, 'findById').mockResolvedValue(c);
    USERS.forEach((M) => vi.spyOn(M, 'exists').mockResolvedValue(M === usedBy ? { _id: 'x' } : null));
    return vi.spyOn(clientRepository, 'hardDeleteById').mockResolvedValue(null);
  };

  it('deletes an inactive, unused client that came from this lead', async () => {
    const del = setup(client());
    await removeUnusedClient(lead);
    expect(del).toHaveBeenCalledWith('c1');
  });

  it.each([
    ['active', client({ status: 'active' }), undefined],
    ['from another lead', client({ convertedFrom: 'other' }), undefined],
    ['used by an invoice', client(), Invoice],
    ['used by a meeting', client(), Meeting],
  ])('keeps a client that is %s', async (_label, c, usedBy) => {
    const del = setup(c, usedBy);
    await removeUnusedClient(lead);
    expect(del).not.toHaveBeenCalled();
  });

  it('never throws, so the lead delete still succeeds', async () => {
    vi.spyOn(clientRepository, 'findById').mockRejectedValue(new Error('db down'));
    await expect(removeUnusedClient(lead)).resolves.toBeUndefined();
  });
});

describe('restoring a lead whose client was removed', () => {
  const deleted = () => ({ _id: 'l1', name: 'Asha', email: 'a@b.test', brand: 'aghori', clientId: 'RE-AG-2026-004', convertedToClient: null, isDeleted: true, save: vi.fn() });

  it('recreates the client with the old client ID', async () => {
    const l = deleted();
    vi.spyOn(leadRepository, 'findById').mockResolvedValue(l);
    vi.spyOn(clientRepository, 'findByEmail').mockResolvedValue(null);
    const create = vi.spyOn(clientRepository, 'create').mockImplementation(async (d) => ({ _id: 'c9', ...d }));

    await restoreLead('l1', { _id: 'u1' });

    expect(create.mock.calls[0][0]).toMatchObject({ clientId: 'RE-AG-2026-004', status: 'inactive', convertedFrom: 'l1', email: 'a@b.test' });
    expect(l).toMatchObject({ convertedToClient: 'c9', clientId: 'RE-AG-2026-004', isDeleted: false });
  });

  it('reuses a client that already has the email', async () => {
    const l = deleted();
    vi.spyOn(leadRepository, 'findById').mockResolvedValue(l);
    const find = vi.spyOn(clientRepository, 'findByEmail').mockResolvedValue({ _id: 'c5', clientId: 'RE-AG-2026-002' });
    const create = vi.spyOn(clientRepository, 'create');

    await restoreLead('l1', { _id: 'u1' });

    expect(find).toHaveBeenCalledWith('a@b.test', 'aghori'); // only this venture's client
    expect(create).not.toHaveBeenCalled();
    expect(l).toMatchObject({ convertedToClient: 'c5', clientId: 'RE-AG-2026-002' });
  });
});

describe('venture is fixed after creation', () => {
  it.each([
    ['refuses a different venture', 'aghori', 'damrru', 400],
    ['allows the same venture', 'aghori', 'aghori', undefined],
    ['allows an old lead without one to get one', null, 'damrru', undefined],
  ])('%s', async (_label, current, next, status) => {
    vi.spyOn(leadRepository, 'findById').mockResolvedValue({ _id: 'l1', status: 'contacted', brand: current });
    vi.spyOn(leadRepository, 'updateById').mockResolvedValue({ _id: 'l1' });

    const result = await updateLead('l1', { brand: next }, { _id: 'u1' }).catch((e) => e);

    expect(result?.statusCode).toBe(status);
  });
});
