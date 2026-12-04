// Venture counts in the client stats are split by status, so each list's chips match what it shows. Runs against a
// throwaway local MongoDB database (skipped when none is running).
import { afterAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import Client from '../client.model.js';
import { getStats } from '../client.service.js';

const dbName = `crm_test_client_stats_${Date.now()}`;
let up = false;
try {
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 2000 });
  up = true;
} catch { /* no local MongoDB: tests below are skipped */ }

describe.skipIf(!up)('client stats (database)', () => {
  afterAll(async () => {
    if (!up) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  it('counts active and inactive clients per venture separately, without deleted or venture-less ones', async () => {
    const createdBy = new mongoose.Types.ObjectId();
    let n = 0;
    const doc = (brand, status, extra = {}) => ({
      clientId: `RE-T-${(n += 1)}`, brand, status, companyName: `Co ${n}`, contactPerson: 'Asha', email: `c${n}@t.test`, createdBy, ...extra,
    });
    // Raw insert: an old record without a venture can't be created through the model any more.
    await Client.collection.insertMany([
      doc('aghori', 'active'), doc('aghori', 'active'),
      doc('aghori', 'inactive'), doc('aghori', 'inactive'), doc('aghori', 'inactive'),
      doc('damrru', 'active'),
      doc('kapaalik', 'inactive'),
      doc('aghori', 'active', { isDeleted: true }),
      doc(undefined, 'active'),
    ]);

    expect(await getStats()).toEqual({
      total: 8,
      active: 4,
      inactive: 4,
      byBrand: { aghori: 2, damrru: 1 },
      byBrandInactive: { aghori: 3, kapaalik: 1 },
    });
  });
});
