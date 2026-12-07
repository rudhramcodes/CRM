// One-time: make lead email unique per venture instead of across the whole CRM.
//   1. Gives every lead without a venture one: its client's venture, else 'panigrahna' (what the app already assumed).
//   2. Replaces the old unique index on email with a unique index on email + venture.
//   3. Lists leads linked to a client of another venture (made by the old email-only matching), to fix by hand.
// Run with --dry-run first (default), then --apply. Run it on deploy: until the old index is dropped, a lead with an
// email another venture already has fails with a database error.
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

const run = async () => {
  const args = process.argv.slice(2);
  if (args.some((arg) => !['--apply', '--dry-run'].includes(arg))) {
    throw new Error('Usage: node server/scripts/leadEmailPerVenture.mjs [--dry-run | --apply]');
  }
  const apply = args.includes('--apply');
  dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
  const { default: config } = await import('../src/config/index.js');
  const { default: Lead } = await import('../src/modules/leads/lead.model.js');
  if (!config.mongodbUri) throw new Error('MONGODB_URI is required.');

  await mongoose.connect(config.mongodbUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    const col = Lead.collection;
    const log = (line) => process.stdout.write(`${line}\n`);
    log(apply ? 'Apply' : 'Dry-run (no writes)');

    // 1. Leads without a venture.
    const noBrand = await col.aggregate([
      { $match: { $or: [{ brand: null }, { brand: { $exists: false } }] } },
      { $lookup: { from: 'clients', localField: 'convertedToClient', foreignField: '_id', as: 'client' } },
      { $project: { email: 1, brand: { $ifNull: [{ $first: '$client.brand' }, 'panigrahna'] } } },
    ]).toArray();
    log(`Leads without a venture: ${noBrand.length}`);
    for (const lead of noBrand) {
      log(`  ${lead.email} -> ${lead.brand}`);
      if (apply) await col.updateOne({ _id: lead._id }, { $set: { brand: lead.brand } });
    }

    // 2. Indexes.
    const indexes = await col.indexes();
    const old = indexes.find((i) => i.unique && JSON.stringify(i.key) === '{"email":1}');
    const fresh = indexes.find((i) => i.unique && JSON.stringify(i.key) === '{"email":1,"brand":1}');
    log(`Old unique email index: ${old ? `${old.name} (will be dropped)` : 'not present'}`);
    log(`Unique email + venture index: ${fresh ? 'already present' : 'will be created'}`);
    if (apply) {
      if (!fresh) await col.createIndex({ email: 1, brand: 1 }, { unique: true });
      if (old) await col.dropIndex(old.name);
    }

    // 3. Leads whose client belongs to another venture.
    const mismatched = await col.aggregate([
      { $match: { brand: { $ne: null } } }, // venture-less leads take their client's venture in step 1
      { $lookup: { from: 'clients', localField: 'convertedToClient', foreignField: '_id', as: 'client' } },
      { $unwind: '$client' },
      { $match: { $expr: { $ne: ['$brand', '$client.brand'] } } },
      { $project: { email: 1, brand: 1, clientId: '$client.clientId', clientBrand: '$client.brand' } },
    ]).toArray();
    log(`Leads linked to a client of another venture (fix by hand): ${mismatched.length}`);
    for (const m of mismatched) log(`  ${m.email}: lead ${m.brand}, client ${m.clientId} (${m.clientBrand})`);
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  // Driver errors can contain the connection string; print only our own messages.
  process.stderr.write(`${error.message?.startsWith('Usage') || error.message?.startsWith('MONGODB_URI')
    ? error.message
    : 'Script failed while accessing MongoDB; no error details printed to protect secrets.'}\n`);
  process.exitCode = 1;
});
