// Email and phone are unique per venture: the same person can be a lead, and a client, of several ventures.
// Runs against a throwaway local MongoDB database (skipped when none is running).
import { afterAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import Lead from '../lead.model.js';
import Client from '../../clients/client.model.js';
import * as leadRepository from '../lead.repository.js';
import { assertPhoneFree, createLead } from '../lead.service.js';

const dbName = `crm_test_lead_venture_${Date.now()}`;
let up = false;
try {
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 2000 });
  await Lead.init(); // build the email + venture unique index
  up = true;
} catch { /* no local MongoDB: tests below are skipped */ }

describe.skipIf(!up)('lead uniqueness per venture (database)', () => {
  afterAll(async () => {
    if (!up) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  const user = { _id: new mongoose.Types.ObjectId(), role: 'admin' };
  const lead = (brand) => ({ name: 'Asha Rao', email: 'asha@acme.test', phone: '+91 98765 43210', brand });

  it('gives the same email a separate lead and client in another venture', async () => {
    const first = await createLead(lead('aghori'), user);
    await assertPhoneFree('9876543210', 'panigrahna');
    const second = await createLead(lead('panigrahna'), user);

    expect(String(second.convertedToClient)).not.toBe(String(first.convertedToClient));
    const clients = await Client.find({ email: 'asha@acme.test' }).sort({ brand: 1 });
    expect(clients.map((c) => c.brand)).toEqual(['aghori', 'panigrahna']);
    expect(second.clientId).toBe(clients[1].clientId);
  });

  it('still refuses the same email or phone within one venture', async () => {
    await expect(createLead(lead('aghori'), user)).rejects.toMatchObject({ statusCode: 409 });
    await expect(assertPhoneFree('+91 98765 43210', 'aghori')).rejects.toMatchObject({ statusCode: 409 });
    await expect(Lead.create({ ...lead('aghori'), createdBy: user._id })).rejects.toMatchObject({ code: 11000 });
  });

  it('undoes the new client and gives its number back when the lead save fails', async () => {
    const before = await Client.countDocuments();
    vi.spyOn(leadRepository, 'create').mockRejectedValueOnce(new Error('save failed'));
    await expect(createLead({ ...lead('damrru'), email: 'fail@acme.test' }, user)).rejects.toThrow('save failed');
    expect(await Client.countDocuments()).toBe(before);

    const next = await createLead({ ...lead('damrru'), email: 'ok@acme.test' }, user);
    expect(next.clientId).toMatch(/-001$/); // the failed attempt's number, not 002
  });
});
