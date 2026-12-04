// Who can do what on a task, run against a throwaway local MongoDB database (skipped when none is running).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import User from '../../auth/auth.model.js';
import Task from '../task.model.js';
import Notification from '../../notifications/notification.model.js';
import Project from '../../projects/project.model.js';
import Client from '../../clients/client.model.js';
import Team from '../../teams/team.model.js';
import * as svc from '../task.service.js';
import { createTaskSchema } from '../task.validation.js';
import { taskDashboard } from '../task.dashboard.js';
import { taskReport, taskScorecard } from '../task.report.js';
import { sendOverdueEscalations, sendTeamDigests } from '../../../jobs/taskEscalation.job.js';

const dbName = `crm_test_task_roles_${Date.now()}`;
let up = false;
try {
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 2000 });
  up = true;
} catch { /* no local MongoDB: tests below are skipped */ }

const mk = (name, role, extra = {}) => User.create({ name, email: `${name.toLowerCase()}@test.local`, password: 'Passw0rd!x', role, ...extra });
let boss; let rahul; let sana; let amit; let mgr; let admin; let clientUser; let base;

describe.skipIf(!up)('task rules by role (database)', () => {
  beforeAll(async () => {
    [boss, rahul, sana, amit, mgr, admin] = await Promise.all([
      mk('Boss', 'team_lead'), mk('Rahul', 'employee'), mk('Sana', 'employee'), mk('Amit', 'employee'), mk('Meera', 'team_lead'), mk('Asha', 'admin'),
    ]);
    clientUser = await mk('Client', 'client');
  });
  afterAll(async () => {
    if (!up) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });
  // Boss gives Rahul a task with Sana helping; Amit is not on it.
  beforeEach(async () => {
    await Task.deleteMany({});
    await Notification.deleteMany({});
    base = (await svc.createTasks({ title: 'Edit teaser', assignedTo: String(rahul._id), helpers: [String(sana._id)], dueDate: new Date(Date.now() + 864e5) }, boss))[0];
  });
  const fresh = (id = base._id) => Task.findById(id).lean();
  const forbidden = (p) => expect(p).rejects.toMatchObject({ statusCode: 403 });

  it('the doer works it, a stranger cannot touch it', async () => {
    await svc.addChecklistItem(base._id, 'Cut', rahul);
    const item = (await fresh()).checklists[0];
    await svc.updateChecklistItem(base._id, item._id, { checked: true }, sana); // helper ticks: task starts
    expect((await fresh()).status).toBe('in_progress');
    await forbidden(svc.addChecklistItem(base._id, 'x', amit));
    await forbidden(svc.addTimeEntry(base._id, { date: new Date(), hours: 1 }, amit));
    await forbidden(svc.updateTask(base._id, { status: 'todo' }, amit));
    await forbidden(svc.reorderTasks('todo', [String(base._id)], amit));
    await expect(svc.bulkUpdate([String(base._id)], { status: 'todo' }, amit)).rejects.toMatchObject({ statusCode: 404 }); // not his to see
    await forbidden(svc.createTask({ title: 'Sub', parent: String(base._id), assignedTo: String(amit._id), dueDate: new Date() }, amit));
  });

  it('only managers of the task plan it', async () => {
    await forbidden(svc.updateTask(base._id, { priority: 'urgent' }, rahul));
    await forbidden(svc.addDependencies(base._id, [], rahul));
    await svc.updateTask(base._id, { priority: 'urgent' }, mgr); // manager role
    await svc.updateTask(base._id, { priority: 'low' }, boss); // creator
    expect((await fresh()).priority).toBe('low');
  });

  it('time: your own entries; managers can remove anyone\'s', async () => {
    await svc.addTimeEntry(base._id, { date: new Date(), hours: 1 }, rahul);
    const entry = (await fresh()).timeEntries[0];
    await forbidden(svc.removeTimeEntry(base._id, entry._id, sana));
    await svc.removeTimeEntry(base._id, entry._id, mgr);
    expect((await fresh()).totalLoggedHours).toBe(0);
  });

  it('only the reviewer approves, also through reorder and bulk', async () => {
    await svc.updateTask(base._id, { status: 'in_progress' }, rahul);
    await svc.updateTask(base._id, { status: 'review' }, rahul);
    await forbidden(svc.reorderTasks('done', [String(base._id)], rahul));
    await forbidden(svc.bulkUpdate([String(base._id)], { status: 'done' }, admin)); // admin is not the reviewer
    await svc.updateTask(base._id, { reviewer: String(mgr._id) }, boss); // hand review over
    await forbidden(svc.updateTask(base._id, { status: 'done' }, boss)); // creator no longer reviews
    await svc.reorderTasks('done', [String(base._id)], mgr);
    const t = await fresh();
    expect(t.status).toBe('done');
    expect(t.progress).toBe(100);
    // Owner, helper and creator hear "Approved" (not the approver). Alerts go out in the background.
    await new Promise((r) => setTimeout(r, 300));
    const approved = await Notification.find({ type: 'task_approved' }).lean();
    expect(approved.map((n) => String(n.recipient)).sort()).toEqual([String(rahul._id), String(sana._id), String(boss._id)].sort());
  });

  it('tags on a done task do not reopen it; a new title does', async () => {
    await svc.updateTask(base._id, { status: 'done' }, boss);
    await svc.updateTask(base._id, { tags: ['final'] }, rahul);
    expect((await fresh()).status).toBe('done');
    await svc.updateTask(base._id, { title: 'Edit teaser v2' }, boss);
    expect((await fresh()).status).toBe('in_progress');
  });

  it('sending yourself a review starts no clock', async () => {
    const own = await svc.createTask({ title: 'Mine', assignedTo: String(boss._id), dueDate: new Date() }, boss);
    await svc.updateTask(own._id, { status: 'review' }, boss);
    expect((await fresh(own._id)).reviewDueAt).toBeNull();
  });

  it('work only goes to active staff, and new tasks start as To do or In progress', async () => {
    await expect(svc.createTask({ title: 'x', assignedTo: String(clientUser._id), dueDate: new Date() }, boss)).rejects.toMatchObject({ statusCode: 400 });
    const off = await mk('Gone', 'employee', { isActive: false });
    await expect(svc.updateTask(base._id, { assignedTo: String(off._id) }, boss)).rejects.toMatchObject({ statusCode: 400 });
    expect(() => createTaskSchema.parse({ title: 'x', assignedTo: String(rahul._id), dueDate: '2026-12-01', status: 'done' })).toThrow();
  });

  it('deleting a task frees the tasks waiting on it', async () => {
    const waiting = await svc.createTask({ title: 'Export', assignedTo: String(sana._id), dueDate: new Date(), dependsOn: [String(base._id)] }, boss);
    await svc.deleteTask(base._id, admin);
    expect((await fresh(waiting._id)).dependsOn).toEqual([]);
    await new Promise((r) => setTimeout(r, 200)); // the "you can start" alert is sent in the background
    expect(await Notification.countDocuments({ recipient: sana._id, title: 'You can start now' })).toBe(1);
  });

  it('a client sees their project task without internal history or emails', async () => {
    const client = await Client.create({ companyName: 'Acme Weddings', contactPerson: 'Priya', email: 'priya@test.local', brand: 'panigrahna', createdBy: boss._id, user: clientUser._id, status: 'active' });
    const project = await Project.create({ title: 'Wedding film', client: client._id, brand: 'panigrahna', ownerId: boss._id, createdBy: boss._id }).catch((e) => { console.error(e.message); return null; });
    expect(project, 'test project could not be created').toBeTruthy();
    await svc.updateTask(base._id, { project: String(project._id) }, boss);
    const seen = await svc.getTaskById(String(base._id), clientUser, client);
    expect(seen.activities).toBeUndefined();
    expect(seen.timeEntries).toBeUndefined();
    expect(seen.assignedTo.email).toBeUndefined();
    // Posting in the chat answers with the same client view, not the internal task.
    const after = await svc.addComment(String(base._id), { text: 'Looks great' }, clientUser, client);
    expect(after.activities).toBeUndefined();
    expect(after.comments.at(-1).text).toBe('Looks great');
    expect(after.comments.at(-1).createdBy.email).toBeUndefined();
  });
  it('who sees which task: own work, own projects, the team they lead; HR and admins all', async () => {
    const seen = async (u) => (await svc.getTasks({ limit: 50 }, u)).tasks.map((t) => t.title);
    const hr = await mk(`Hr${Date.now()}`, 'hr');
    const lead = await mk(`Lead${Date.now()}`, 'team_lead');
    await Team.deleteMany({});
    expect(await seen(amit)).toEqual([]); // not on it, not on its project, leads nobody
    expect(await seen(sana)).toEqual(['Edit teaser']); // helper
    expect(await seen(lead)).toEqual([]); // a team lead with no team sees only their own
    await Team.create({ name: `Edit ${Date.now()}`, kind: 'department', lead: lead._id, members: [lead._id, rahul._id] });
    expect(await seen(lead)).toEqual(['Edit teaser']); // Rahul is in the team they lead
    const selfTask = (await svc.createTasks({ title: 'Rahul self', assignedTo: String(rahul._id), dueDate: new Date() }, rahul))[0];
    expect((await seen(lead)).sort()).toEqual(['Edit teaser', 'Rahul self']); // even work Rahul gave himself
    await Task.deleteOne({ _id: selfTask._id });
    expect(await seen(hr)).toEqual(['Edit teaser']);
    expect(await seen(admin)).toEqual(['Edit teaser']);
    await expect(svc.assertVisible(String(base._id), amit)).rejects.toMatchObject({ statusCode: 404 });
    await Client.deleteMany({}); // one client per test db (clientId index)
    const client = await Client.create({ companyName: 'Brand Co', contactPerson: 'Ravi', email: `ravi${Date.now()}@test.local`, brand: 'panigrahna', createdBy: boss._id, status: 'active' });
    const project = await Project.create({ title: 'Brand film', client: client._id, brand: 'panigrahna', ownerId: boss._id, createdBy: boss._id, teamMembers: [{ user: amit._id }] });
    await svc.updateTask(base._id, { project: String(project._id) }, boss);
    expect(await seen(amit)).toEqual(['Edit teaser']); // now on the task's project
  });

  it('dashboard: my numbers, my team, the company', async () => {
    await Team.deleteMany({});
    const lead = await mk(`Dl${Date.now()}`, 'team_lead');
    const team = await Team.create({ name: 'IT', kind: 'department', lead: lead._id, members: [lead._id, rahul._id] });
    const day = 864e5;
    // Rahul: one overdue, one done on time this week (plus base: due tomorrow, Sana helping). Amit: one due today, outside the team.
    await Task.create([
      { title: 'Late', assignedTo: rahul._id, createdBy: rahul._id, dueDate: new Date(Date.now() - 3 * day) },
      { title: 'Shipped', assignedTo: rahul._id, createdBy: lead._id, status: 'done', completedAt: new Date(), dueDate: new Date(Date.now() + day) },
      { title: 'Today', assignedTo: amit._id, createdBy: admin._id, dueDate: new Date() },
    ]);
    const mine = await taskDashboard(rahul);
    expect(mine.scope).toBe('me');
    expect(mine.kpis).toMatchObject({ open: 2, overdue: 1, doneWeek: 1, onTimePct: 100 });
    expect(mine.days).toHaveLength(7);

    const t = await taskDashboard(lead);
    expect(t.scope).toBe('team'); // a lead starts on their team
    expect(t.kpis).toMatchObject({ open: 2, overdue: 1, doneWeek: 1 });
    expect(t.workload.map((w) => w.user.name)).toEqual(['Rahul']); // Sana helps but isn't in the team
    await expect(taskDashboard(amit, { scope: 'team', team: String(team._id) })).rejects.toMatchObject({ statusCode: 403 });

    const co = await taskDashboard(admin);
    expect(co.scope).toBe('all');
    expect(co.kpis.open).toBe(3);
    expect(co.teams).toEqual([expect.objectContaining({ name: 'IT', open: 2, overdue: 1, doneWeek: 1 })]);
    expect((await taskDashboard(admin, { scope: 'team', team: String(team._id) })).team.name).toBe('IT'); // admins pick any team
    expect((await taskDashboard(amit, { scope: 'all' })).kpis.open).toBe(1); // only what Amit can see

    // The list behind a team tile: only tasks the team's people own or help on.
    const list = await svc.getTasks({ team: String(team._id), page: 1, limit: 50, sort: '-createdAt' }, admin);
    expect(list.tasks.map((x) => x.title)).not.toContain('Today');
    expect(list.tasks.map((x) => x.title)).toEqual(expect.arrayContaining(['Late', 'Shipped']));

    // The IT lead gives Amit (Brand team) a task: it counts in the lead's Mine, the IT team and the Brand team, and the lists match.
    const brand = await Team.create({ name: 'Brand', kind: 'brand', lead: mgr._id, members: [mgr._id, amit._id] });
    await Task.create({ title: '50 images', assignedTo: amit._id, createdBy: lead._id, dueDate: new Date(Date.now() + 2 * day) });
    expect((await taskDashboard(lead, { scope: 'me' })).kpis.open).toBe(1);
    expect((await taskDashboard(lead)).kpis.open).toBe(3);
    expect((await taskDashboard(mgr)).kpis.open).toBe(2);
    expect((await taskDashboard(lead)).workload.map((w) => w.user.name)).toEqual(['Rahul']); // Amit's load stays in his team
    const titles = async (q) => (await svc.getTasks({ page: 1, limit: 50, sort: '-createdAt', ...q }, lead)).tasks.map((x) => x.title);
    expect(await titles({ involves: String(lead._id) })).toEqual(['50 images', 'Shipped']);
    expect(await titles({ team: String(team._id), open: 'true' })).toHaveLength(3);
    expect((await svc.getTasks({ team: String(brand._id), open: 'true', page: 1, limit: 50, sort: '-createdAt' }, admin)).tasks).toHaveLength(2);
  });

  it('overdue: lead + assigner at 1 day, admins at 3, each once; Monday digest to the lead', async () => {
    await Team.deleteMany({});
    await Team.create({ name: 'Video', kind: 'department', lead: mgr._id, members: [mgr._id, rahul._id] });
    const day = 864e5;
    const late = await Task.create({ title: 'Late cut', assignedTo: rahul._id, createdBy: boss._id, dueDate: new Date(Date.now() - 1.5 * day) });
    const sentTo = async () => (await Notification.find({ type: 'task_overdue' }).lean()).map((n) => String(n.recipient)).sort();

    expect(await sendOverdueEscalations()).toBe(2);
    expect(await sentTo()).toEqual([String(boss._id), String(mgr._id)].sort()); // never Rahul himself
    expect(await sendOverdueEscalations()).toBe(0); // same day again: nothing

    await Task.updateOne({ _id: late._id }, { dueDate: new Date(Date.now() - 4 * day) }); // a new due date restarts the ladder
    await Notification.deleteMany({});
    await sendOverdueEscalations();
    expect(await sentTo()).toEqual(expect.arrayContaining([String(mgr._id), String(boss._id), String(admin._id)]));

    expect(await sendTeamDigests()).toBe(1);
    const digest = await Notification.findOne({ type: 'task_digest' }).lean();
    expect(String(digest.recipient)).toBe(String(mgr._id));
    expect(digest.message).toMatch(/^Video · 2 open · 1 overdue/);
    expect(await sendTeamDigests()).toBe(0); // once a day
  });

  it('report: per person figures, scorecard, and who may see whom', async () => {
    await Team.deleteMany({});
    const team = await Team.create({ name: 'Video', kind: 'department', lead: mgr._id, members: [mgr._id, rahul._id] });
    const day = 864e5;
    const now = Date.now();
    await Task.create([
      // on time, reviewed by Meera in 2 h, 3 h logged of 4 estimated
      { title: 'Alpha', assignedTo: rahul._id, createdBy: mgr._id, reviewer: mgr._id, status: 'done', dueDate: new Date(now + day), reviewRequestedAt: new Date(now - 2 * 36e5), completedAt: new Date(now), estimatedHours: 4, totalLoggedHours: 3 },
      // 2 days late
      { title: 'Beta', assignedTo: rahul._id, createdBy: mgr._id, status: 'done', dueDate: new Date(now - 3 * day), completedAt: new Date(now - day) },
    ]);
    const r = await taskReport(mgr);
    const rahulRow = r.rows.find((x) => x.user.name === 'Rahul');
    expect(rahulRow).toMatchObject({ done: 2, onTimePct: 50, late: 1, hoursLogged: 3, hoursEstimated: 4, open: 1 }); // base task is open
    expect(rahulRow.avgDelayDays).toBeGreaterThanOrEqual(1);
    expect(r.rows.find((x) => x.user.name === 'Meera')).toMatchObject({ reviews: 1, avgReviewHours: 2 });
    expect(r.rows.map((x) => x.user.name)).not.toContain('Amit'); // not in Meera's team

    expect((await taskReport(rahul)).rows.map((x) => x.user.name)).toEqual(['Rahul']); // an employee: only themself
    await forbidden(taskReport(amit, { team: String(team._id) }));
    expect((await taskReport(admin, { team: String(team._id) })).rows.length).toBe(2);

    const card = await taskScorecard(mgr, String(rahul._id));
    expect(card.weeks).toHaveLength(8);
    expect(card.weeks.reduce((a, w) => a + w.done, 0)).toBe(2);
    expect(card.total).toMatchObject({ done: 2, late: 1 });
    await forbidden(taskScorecard(amit, String(rahul._id)));
  });

  it('rebalance: a lead moves several tasks at once, history on each, old and new owner told', async () => {
    const second = (await svc.createTasks({ title: 'Color grade', assignedTo: String(rahul._id), dueDate: new Date(Date.now() + 864e5) }, boss))[0];
    await Notification.deleteMany({});
    await svc.bulkUpdate([String(base._id), String(second._id)], { assignedTo: String(amit._id) }, mgr);
    for (const t of [await fresh(), await fresh(second._id)]) {
      expect(String(t.assignedTo)).toBe(String(amit._id));
      expect(t.activities.some((a) => a.action === 'assigned' && String(a.performedBy) === String(mgr._id))).toBe(true);
    }
    const sent = async () => (await Notification.find({}).lean()).map((n) => `${n.type}:${n.recipient}`);
    await expect.poll(sent).toEqual(expect.arrayContaining([`task_assigned:${amit._id}`, `task_reassigned:${rahul._id}`]));
    await expect.poll(async () => (await sent()).filter((x) => x === `task_assigned:${amit._id}`).length).toBe(2); // one per task
    await forbidden(svc.bulkUpdate([String(base._id)], { assignedTo: String(sana._id) }, amit)); // the new owner, an employee, can't hand it on
  });

  it('employees give work only to themselves; HR gives it to anyone', async () => {
    const hr = await mk(`Hr2${Date.now()}`, 'hr');
    await forbidden(svc.createTasks({ title: 'For Sana', assignedTo: String(sana._id), dueDate: new Date() }, amit));
    await forbidden(svc.updateTask(base._id, { helpers: [String(sana._id), String(amit._id)] }, rahul));
    expect((await svc.createTasks({ title: 'Mine', assignedTo: String(amit._id), dueDate: new Date() }, amit))[0].title).toBe('Mine');
    expect((await svc.createTasks({ title: 'From HR', assignedTo: String(amit._id), dueDate: new Date() }, hr))[0].title).toBe('From HR');
  });
});
