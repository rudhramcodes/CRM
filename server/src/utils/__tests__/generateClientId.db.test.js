// Client IDs come from one atomic counter per venture and year. Runs against a throwaway local MongoDB database
// (skipped when none is running).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import Client from '../../modules/clients/client.model.js';
import { Counter } from '../../modules/employees/employee.model.js';
import generateClientId, { releaseClientId } from '../generateClientId.js';

const dbName = `crm_test_client_id_${Date.now()}`;
let up = false;
try {
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 2000 });
  up = true;
} catch { /* no local MongoDB: tests below are skipped */ }

const year = new Date().getFullYear();
// Raw insert of clients that already hold these IDs (as if made before the counter existed).
const existing = (...ids) => Client.collection.insertMany(ids.map((clientId, i) => ({
  clientId, brand: 'x', companyName: `Co ${clientId}`, contactPerson: 'Asha', email: `${i}-${clientId}@t.test`,
})));

describe.skipIf(!up)('generateClientId (database)', () => {
  beforeAll(async () => {
    await Counter.init(); // the unique key index must exist, as it does in production
  });
  afterAll(async () => {
    if (!up) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  it('gives every one of many simultaneous requests a different ID', async () => {
    const ids = await Promise.all(Array.from({ length: 25 }, () => generateClientId('aghori')));
    expect(new Set(ids).size).toBe(25);
    expect(ids.slice().sort()[0]).toBe(`RE-AG-${year}-001`);
  });

  it('continues after the highest existing ID when the counter is new', async () => {
    await existing(`RE-DM-${year}-007`, `RE-DM-${year}-041`, `RE-DM-${year}-012`);
    expect(await generateClientId('damrru')).toBe(`RE-DM-${year}-042`);
    expect(await generateClientId('damrru')).toBe(`RE-DM-${year}-043`);
  });

  it('counts past 999 (the old text sort kept returning …-1000)', async () => {
    await existing(`RE-KP-${year}-999`, `RE-KP-${year}-1000`);
    expect(await generateClientId('kapaalik')).toBe(`RE-KP-${year}-1001`);
  });

  it('keeps a separate sequence per venture', async () => {
    expect(await generateClientId('tandavs')).toBe(`RE-TD-${year}-001`);
    expect(await generateClientId('kalyannam')).toBe(`RE-KL-${year}-001`);
  });

  it('gives back an unkept number only while it is still the latest', async () => {
    const first = await generateClientId('house_of_joggi');
    await releaseClientId(first);
    expect(await generateClientId('house_of_joggi')).toBe(first); // reused, no gap

    await generateClientId('house_of_joggi');
    await releaseClientId(first); // a later number is out: giving this one back would repeat it
    expect(await generateClientId('house_of_joggi')).toBe(`RE-HG-${year}-003`);
  });
});
