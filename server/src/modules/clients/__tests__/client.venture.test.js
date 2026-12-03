import { afterEach, expect, it, vi } from 'vitest';
import * as clientRepository from '../client.repository.js';
import { update } from '../client.service.js';

afterEach(() => vi.restoreAllMocks());

it.each([
  ['refuses a different venture', 'aghori', 'damrru', 400],
  ['allows the same venture', 'aghori', 'aghori', undefined],
  ['allows an edit that leaves the venture out', 'aghori', undefined, undefined],
  ['allows an old client without one to get one', undefined, 'damrru', undefined],
])('%s', async (_label, current, next, status) => {
  vi.spyOn(clientRepository, 'findById').mockResolvedValue({ _id: 'c1', brand: current });
  const save = vi.spyOn(clientRepository, 'updateById').mockResolvedValue({ _id: 'c1' });

  const result = await update('c1', { brand: next, companyName: 'Acme' }, { _id: 'u1' }).catch((e) => e);

  expect(result?.statusCode).toBe(status);
  expect(save).toHaveBeenCalledTimes(status ? 0 : 1);
});
