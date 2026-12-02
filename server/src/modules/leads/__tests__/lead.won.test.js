import { afterEach, expect, it, vi } from 'vitest';
import * as leadRepository from '../lead.repository.js';
import { bulkDelete, bulkUpdateStatus, deleteLead, updateLead } from '../lead.service.js';

afterEach(() => vi.restoreAllMocks());

const user = { _id: 'u1', name: 'Admin', role: 'admin' };

it.each(['new', 'contacted', 'proposal_sent', 'lost'])('refuses moving a won lead to %s', async (status) => {
  vi.spyOn(leadRepository, 'findById').mockResolvedValue({ _id: 'l1', status: 'won' });
  const save = vi.spyOn(leadRepository, 'updateById');

  const error = await updateLead('l1', { status }, user).catch((e) => e);

  expect(error.statusCode).toBe(400);
  expect(save).not.toHaveBeenCalled();
});

it('still lets a won lead be edited without a stage change', async () => {
  vi.spyOn(leadRepository, 'findById').mockResolvedValue({ _id: 'l1', status: 'won' });
  vi.spyOn(leadRepository, 'updateById').mockResolvedValue({ _id: 'l1', status: 'won' });

  await expect(updateLead('l1', { status: 'won', company: 'Acme' }, user)).resolves.toMatchObject({ status: 'won' });
});

it('refuses a bulk stage change that includes won leads', async () => {
  vi.spyOn(leadRepository, 'countAll').mockResolvedValue(2);
  const update = vi.spyOn(leadRepository, 'updateMany');

  const error = await bulkUpdateStatus(['a', 'b', 'c'], { status: 'contacted' }, user).catch((e) => e);

  expect(error.statusCode).toBe(400);
  expect(error.message).toMatch(/^2 selected lead\(s\) are already won/);
  expect(update).not.toHaveBeenCalled();
});

it('clears the old lost reason when a lost lead moves on', async () => {
  vi.spyOn(leadRepository, 'findById').mockResolvedValue({ _id: 'l1', status: 'lost', lostReason: 'Price' });
  const update = vi.spyOn(leadRepository, 'updateById').mockResolvedValue({ _id: 'l1' });

  await updateLead('l1', { status: 'contacted' }, user);

  expect(update.mock.calls[0][1]).toMatchObject({ status: 'contacted', lostReason: null });
});

it('clears stale lost reasons in a bulk stage change', async () => {
  vi.spyOn(leadRepository, 'countAll').mockResolvedValue(0);
  const update = vi.spyOn(leadRepository, 'updateMany').mockResolvedValue({ modifiedCount: 2 });

  await bulkUpdateStatus(['a', 'b'], { status: 'contacted' }, user);

  expect(update.mock.calls[0][1]).toMatchObject({ status: 'contacted', lostReason: null });
});

it('refuses deleting a won lead', async () => {
  vi.spyOn(leadRepository, 'findById').mockResolvedValue({ _id: 'l1', status: 'won' });
  const del = vi.spyOn(leadRepository, 'deleteById');

  const error = await deleteLead('l1').catch((e) => e);

  expect(error.statusCode).toBe(400);
  expect(del).not.toHaveBeenCalled();
});

it('refuses a bulk delete that includes won leads', async () => {
  vi.spyOn(leadRepository, 'countAll').mockResolvedValue(1);
  const del = vi.spyOn(leadRepository, 'deleteMany');

  const error = await bulkDelete(['a', 'b'], user).catch((e) => e);

  expect(error.message).toMatch(/^1 selected lead\(s\) are already won and can't be deleted/);
  expect(del).not.toHaveBeenCalled();
});
