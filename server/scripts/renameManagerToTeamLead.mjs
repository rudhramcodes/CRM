// One-off (2026-12): the "manager" role is now "team_lead". Renames it on every user and on the
// saved role-permission override, so old data matches the new code.
//
//   node scripts/renameManagerToTeamLead.mjs           dry run: counts only
//   node scripts/renameManagerToTeamLead.mjs --apply   write the changes
import mongoose from 'mongoose';
import config from '../src/config/index.js';

const apply = process.argv.includes('--apply');
await mongoose.connect(config.mongodbUri);
const db = mongoose.connection.db;

const users = await db.collection('users').countDocuments({ role: 'manager' });
const setting = await db.collection('settings').findOne({ key: 'role_permissions:manager' });
console.log(`[team-lead]${apply ? '' : ' [dry-run]'} users with role manager: ${users}, saved permission override: ${setting ? 'yes' : 'no'}`);

if (apply) {
  const r = await db.collection('users').updateMany({ role: 'manager' }, { $set: { role: 'team_lead' } });
  if (setting) {
    await db.collection('settings').deleteOne({ key: 'role_permissions:team_lead' });
    await db.collection('settings').updateOne({ _id: setting._id }, { $set: { key: 'role_permissions:team_lead' } });
  }
  console.log(`[team-lead] renamed ${r.modifiedCount} users${setting ? ' and the permission override' : ''}`);
}
await mongoose.disconnect();
