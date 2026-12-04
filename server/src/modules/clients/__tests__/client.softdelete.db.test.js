// Deleting a client hides it but keeps the record, so its projects and invoices keep their client. Runs against a
// throwaway local MongoDB database (skipped when none is running).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import User from '../../auth/auth.model.js';
import Client, { DELETED_CLIENT_MESSAGE } from '../client.model.js';
import Project from '../../projects/project.model.js';
import * as svc from '../client.service.js';
import { createProject } from '../../projects/project.service.js';

const dbName = `crm_test_client_softdelete_${Date.now()}`;
let up = false;
try {
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 2000 });
  up = true;
} catch { /* no local MongoDB: tests below are skipped */ }

const mk = (name, role) => User.create({ name, email: `${name.toLowerCase()}@test.local`, password: 'Passw0rd!x', role });
const mkClient = (over) => Client.create({
  companyName: 'Acme Weddings', contactPerson: 'Priya', email: 'priya@acme.test', brand: 'panigrahna',
  status: 'active', createdBy: boss._id, ...over,
});
let boss; let admin; let owner;

describe.skipIf(!up)('soft-deleting clients (database)', () => {
  beforeAll(async () => {
    [boss, admin, owner] = await Promise.all([mk('Boss', 'super_admin'), mk('Asha', 'admin'), mk('Meera', 'team_lead')]);
  });
  afterAll(async () => {
    if (!up) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  it('keeps the record, hides it from lists and stats, and linked projects still show it', async () => {
    const client = await mkClient({ clientId: 'RE-PG-2026-901' });
    const project = await createProject({ title: 'Sharma film', client: String(client._id), ownerId: String(owner._id), budget: 1000 }, boss);

    await svc.remove(String(client._id), boss);

    const stored = await Client.findById(client._id).lean();
    expect(stored).toMatchObject({ isDeleted: true, deletedBy: boss._id });
    const ids = (r) => r.clients.map((c) => String(c._id));
    expect(ids(await svc.getAll({}, {}, admin))).not.toContain(String(client._id));
    expect(ids(await svc.getAll({ deleted: true }, {}, boss))).toContain(String(client._id));
    expect((await svc.getStats()).total).toBe(0);
    const linked = await Project.findById(project._id).populate('client', 'companyName');
    expect(linked.client.companyName).toBe('Acme Weddings');
  });

  it('only super admins open or list deleted clients', async () => {
    const client = await mkClient({ clientId: 'RE-PG-2026-902', email: 'b@acme.test', isDeleted: true });
    await expect(svc.getById(String(client._id), admin)).rejects.toMatchObject({ statusCode: 404 });
    expect((await svc.getById(String(client._id), boss)).isDeleted).toBe(true);
    await expect(svc.getAll({ deleted: true }, {}, admin)).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.update(String(client._id), { companyName: 'New name' }, boss)).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.remove(String(client._id), boss)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('refuses new work for a deleted client', async () => {
    const client = await mkClient({ clientId: 'RE-PG-2026-903', email: 'c@acme.test', isDeleted: true });
    await expect(createProject({ title: 'New film', client: String(client._id), ownerId: String(owner._id), budget: 1 }, boss))
      .rejects.toMatchObject({ statusCode: 400, message: DELETED_CLIENT_MESSAGE });
  });

  it("a deleted client's GST number offers Restore to super admins, and restore brings it back", async () => {
    const client = await mkClient({ clientId: 'RE-PG-2026-904', email: 'd@acme.test', gstNumber: '27AAAAA0000A1Z5' });
    await svc.remove(String(client._id), boss);

    const err = await svc.create({ brand: 'panigrahna', companyName: 'Other', contactPerson: 'Ravi', email: 'r@x.test', gstNumber: '27AAAAA0000A1Z5' }, boss).catch((e) => e);
    expect(err.statusCode).toBe(409);
    expect(err.errors[0]).toMatchObject({ field: 'gstNumber', deletedClientId: String(client._id) });
    const asAdmin = await svc.create({ brand: 'panigrahna', companyName: 'Other', contactPerson: 'Ravi', email: 'r@x.test', gstNumber: '27AAAAA0000A1Z5' }, admin).catch((e) => e);
    expect(asAdmin.errors[0].deletedClientId).toBeUndefined();

    const back = await svc.restore(String(client._id));
    expect(back).toMatchObject({ isDeleted: false, deletedAt: null, deletedBy: null });
    expect((await svc.getAll({}, {}, admin)).clients.map((c) => String(c._id))).toContain(String(client._id));
  });

  it('refuses a restore when a live client now has the GST number', async () => {
    const gone = await mkClient({ clientId: 'RE-PG-2026-905', email: 'e@acme.test', gstNumber: '29AAAAA0000A1Z5', isDeleted: true });
    await mkClient({ clientId: 'RE-PG-2026-906', email: 'f@acme.test', companyName: 'Taken Ltd', gstNumber: '29AAAAA0000A1Z5' });
    await expect(svc.restore(String(gone._id))).rejects.toMatchObject({ statusCode: 409 });
  });
});
