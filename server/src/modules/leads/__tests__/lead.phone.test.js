import { afterEach, describe, expect, it, vi } from 'vitest';
import Lead from '../lead.model.js';
import * as leadRepository from '../lead.repository.js';
import { assertPhoneFree, restoreLead, updateLead } from '../lead.service.js';

afterEach(() => vi.restoreAllMocks());

describe('findByPhone matches the same number however it was typed', () => {
  // The database narrows by regex; the found leads are then confirmed with libphonenumber-js.
  const lookup = async (phone, stored) => {
    const find = vi.spyOn(Lead, 'find').mockReturnValue({
      select: async () => stored.map((p, i) => ({ name: `Lead ${i}`, phone: p })),
    });
    const found = await leadRepository.findByPhone(phone, 'aghori');
    return { found, re: find.mock.calls[0]?.[0].phone, filter: find.mock.calls[0]?.[0] };
  };

  it.each(['98765 43210', '+91 98765 43210', '09876543210', '98765-43210', '+919876543210'])('stored as %s', async (stored) => {
    const { found, re } = await lookup('9876543210', [stored]);
    expect(re.test(stored)).toBe(true);
    expect(found?.phone).toBe(stored);
  });

  it.each(['98765 43211', '1234567890', '98765432101'])('regex skips %s', async (stored) => {
    const { re } = await lookup('+91 98765 43210', []);
    expect(re.test(stored)).toBe(false);
  });

  it('looks only within the venture', async () => {
    const { filter } = await lookup('9876543210', []);
    expect(filter.brand).toBe('aghori');
  });

  it('checks numbers shorter than 10 digits too, by the full number', async () => {
    // Same 8 national digits, different country: only the Singapore number matches.
    const { found, re } = await lookup('+65 8123 4567', ['99 8123 4567', '+65 81234567']);
    expect(re.test('+6581234567')).toBe(true);
    expect(found?.phone).toBe('+65 81234567');
  });

  it('ignores text that is not a phone number', async () => {
    const find = vi.spyOn(Lead, 'find');
    expect(await leadRepository.findByPhone('abc')).toBeNull();
    expect(find).not.toHaveBeenCalled();
  });
});

describe('duplicate phone', () => {
  it('refuses with the other lead named on the phone field', async () => {
    vi.spyOn(leadRepository, 'findByPhone').mockResolvedValue({ name: 'Asha Rao' });

    const error = await assertPhoneFree('9876543210', 'aghori').catch((e) => e);

    expect(error.statusCode).toBe(409);
    expect(error.errors).toEqual([{ field: 'phone', message: 'A lead with this phone number already exists in this venture (Asha Rao)' }]);
  });

  it('only checks an edit when the number actually changes', async () => {
    vi.spyOn(leadRepository, 'findById').mockResolvedValue({ _id: 'l1', status: 'contacted', phone: '+91 98765 43210' });
    vi.spyOn(leadRepository, 'updateById').mockResolvedValue({ _id: 'l1' });
    const find = vi.spyOn(leadRepository, 'findByPhone').mockResolvedValue({ name: 'Other' });

    await updateLead('l1', { phone: '98765 43210' }, { _id: 'u1' });
    expect(find).not.toHaveBeenCalled();

    const error = await updateLead('l1', { phone: '98765 00000' }, { _id: 'u1' }).catch((e) => e);
    expect(find).toHaveBeenCalledWith('98765 00000', 'panigrahna', 'l1');
    expect(error.statusCode).toBe(409);
  });
});

describe('restoring a lead whose phone another lead now has', () => {
  it('refuses, naming the other lead', async () => {
    const lead = { _id: 'd1', phone: '98765 43210', convertedToClient: 'c1', isDeleted: true, save: vi.fn() };
    vi.spyOn(leadRepository, 'findById').mockResolvedValue(lead);
    vi.spyOn(leadRepository, 'findByPhone').mockResolvedValue({ name: 'Asha Rao' });

    const error = await restoreLead('d1', { _id: 'u1' }).catch((e) => e);

    expect(error.statusCode).toBe(409);
    expect(error.message).toBe('A lead with this phone number already exists in this venture (Asha Rao)');
    expect(lead.save).not.toHaveBeenCalled();
  });
});
