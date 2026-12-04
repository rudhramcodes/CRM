// A won lead's alert links to the client, so it goes only to people who can open clients. Runs against a throwaway
// local MongoDB database (skipped when none is running).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import User from '../../auth/auth.model.js';
import Lead from '../lead.model.js';
import Notification from '../../notifications/notification.model.js';
import { updateLead } from '../lead.service.js';

const dbName = `crm_test_lead_won_notify_${Date.now()}`;
let up = false;
try {
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 2000 });
  up = true;
} catch { /* no local MongoDB: tests below are skipped */ }

const mk = (name, role, readOnlyModules = []) => User.create({
  name, email: `${name.toLowerCase()}@test.local`, password: 'Passw0rd!x', role, readOnlyModules,
});

let admin; let manager; let editor; let seller; let leadsOnly;

describe.skipIf(!up)('won-lead alerts (database)', () => {
  beforeAll(async () => {
    [admin, manager, editor, seller, leadsOnly] = await Promise.all([
      mk('Asha', 'admin'), mk('Meera', 'team_lead'), mk('Ravi', 'employee'),
      mk('Pooja', 'employee', ['leads', 'clients']), mk('Kiran', 'employee', ['leads']),
    ]);
  }, 30000);
  afterAll(async () => {
    if (!up) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  it('reach managers and up and employees with a clients grant, not other employees', async () => {
    const lead = await Lead.create({
      name: 'Sharma', email: 'sharma@t.test', phone: '+919876543210', brand: 'aghori', status: 'contacted', createdBy: admin._id,
    });

    await updateLead(String(lead._id), { status: 'won' }, admin);
    // Alerts are sent without waiting: poll briefly instead of guessing a delay.
    const sent = () => Notification.find({ type: 'lead_converted' }).lean();
    for (let i = 0; i < 50 && (await sent()).length < 2; i += 1) await new Promise((r) => setTimeout(r, 100));

    const got = (await sent()).map((n) => String(n.recipient)).sort();
    expect(got).toEqual([String(manager._id), String(seller._id)].sort());
    expect(got).not.toContain(String(editor._id));
    expect(got).not.toContain(String(leadsOnly._id));
  }, 30000);
});
