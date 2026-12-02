// One-off: User.location was renamed to User.officeLocation. Moves saved values across.
// Usage: node scripts/renameUserLocation.mjs [--dry-run | --apply]   (dry-run by default)
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

const run = async () => {
  const args = process.argv.slice(2);
  if (args.some((a) => !['--apply', '--dry-run'].includes(a)) || (args.includes('--apply') && args.includes('--dry-run'))) {
    throw new Error('Usage: node scripts/renameUserLocation.mjs [--dry-run | --apply]');
  }
  const apply = args.includes('--apply');
  dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
  const { default: config } = await import('../src/config/index.js');
  const { default: User } = await import('../src/modules/auth/auth.model.js');
  if (!config.mongodbUri) throw new Error('MONGODB_URI is required.');

  await mongoose.connect(config.mongodbUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    // Raw collection: the schema no longer knows `location`. Skip anyone already set on the new field.
    const filter = { location: { $exists: true }, officeLocation: { $exists: false } };
    const count = await User.collection.countDocuments(filter);
    if (!apply) {
      process.stdout.write(`Dry-run: ${count} user(s) would move location → officeLocation. Re-run with --apply.\n`);
      return;
    }
    const res = await User.collection.updateMany(filter, { $rename: { location: 'officeLocation' } });
    process.stdout.write(`Renamed on ${res.modifiedCount} of ${count} user(s).\n`);
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  // Driver errors can contain the connection string; print only our own messages.
  process.stderr.write(`${error.message?.startsWith('Usage') || error.message?.startsWith('MONGODB') ? error.message : 'Failed while connecting to or updating MongoDB.'}\n`);
  process.exitCode = 1;
});
