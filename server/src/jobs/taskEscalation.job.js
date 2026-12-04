import cron from 'node-cron';
import Task from '../modules/tasks/task.model.js';
import User from '../modules/auth/auth.model.js';
import Team from '../modules/teams/team.model.js';
import Notification from '../modules/notifications/notification.model.js';
import * as notificationService from '../modules/notifications/notification.service.js';
import { taskLink } from '../modules/tasks/task.service.js';
import { istDay, taskDashboard } from '../modules/tasks/task.dashboard.js';
import logger from '../utils/logger.js';

const DAY = 86400000;
const str = (x) => String(x?._id || x || '');
const ADMINS = ['admin', 'super_admin'];
const activeAdmins = () => User.find({ role: { $in: ADMINS }, isActive: { $ne: false } }).select('_id').lean();
// Leads of every team this person is in (not the person themself).
export const leadsOf = async (userId) => (await Team.find({ members: userId, lead: { $ne: null } }).select('lead').lean())
  .map((t) => str(t.lead)).filter((id) => id !== str(userId));

// Overdue escalation, daily 10 am IST. Waiting in review is the review job's business, not this one.
//   1+ day late: the owner's team lead(s) and whoever gave the task
//   3+ days late: the admins too
// overdueLevel + overdueFor are claimed with a conditional update, so restarts and several servers never repeat a push;
// a new due date starts the ladder again.
export const sendOverdueEscalations = async (now = new Date()) => {
  const today = istDay(now);
  const tasks = await Task.find({ status: { $nin: ['done', 'review'] }, dueDate: { $lt: today }, assignedTo: { $ne: null } })
    .select('title project dueDate assignedTo createdBy overdueLevel overdueFor').populate('assignedTo', 'name').lean();
  let admins;
  let sent = 0;
  for (const t of tasks) {
    const days = Math.round((today - istDay(t.dueDate)) / DAY);
    const level = days >= 3 ? 2 : 1;
    const prev = t.overdueFor && +t.overdueFor === +t.dueDate ? t.overdueLevel : 0;
    if (prev >= level) continue;
    const { modifiedCount } = await Task.updateOne(
      { _id: t._id, $or: [{ overdueFor: { $ne: t.dueDate } }, { overdueLevel: { $lt: level } }] },
      { $set: { overdueFor: t.dueDate, overdueLevel: level } },
    );
    if (!modifiedCount) continue;

    const to = new Set();
    if (prev < 1) [...await leadsOf(t.assignedTo._id), str(t.createdBy)].forEach((id) => to.add(id));
    if (level === 2) (admins ||= await activeAdmins()).forEach((a) => to.add(str(a)));
    to.delete(str(t.assignedTo));
    to.delete('');
    for (const recipient of to) {
      await notificationService.createAndSend({
        recipient, referenceId: t._id, referenceModel: 'Task', link: taskLink(t), dedup: false,
        ...notificationService.buildNotification('task_overdue', { taskTitle: t.title, ownerName: t.assignedTo.name, days }),
      }).catch((err) => logger.error(`Task overdue cron: ${err.message}`));
      sent += 1;
    }
  }
  if (sent) logger.info(`Task overdue cron: ${sent} alerts`);
  return sent;
};

// Monday 9 am IST: each team lead gets one line about their team(s), from the same numbers as the dashboard.
export const sendTeamDigests = async (now = new Date()) => {
  const leadIds = await Team.distinct('lead', { lead: { $ne: null } });
  const leads = await User.find({ _id: { $in: leadIds }, isActive: { $ne: false } }).lean();
  let sent = 0;
  for (const lead of leads) {
    // shortcut: "already sent today" check, not a claim; two servers starting the same second could both send. Fine for one server.
    if (await Notification.exists({ recipient: lead._id, type: 'task_digest', createdAt: { $gte: istDay(now) } })) continue;
    const d = await taskDashboard(lead, { scope: 'team' });
    const k = d.kpis;
    if (!k.open && !k.doneWeek) continue;
    const text = [
      d.team?.name,
      `${k.open} open`,
      k.overdue && `${k.overdue} overdue`,
      `${k.dueWeek} due this week`,
      `${k.doneWeek} done last week${k.onTimePct == null ? '' : ` (${k.onTimePct}% on time)`}`,
    ].filter(Boolean).join(' · ');
    await notificationService.createAndSend({
      recipient: lead._id, link: '/tasks/dashboard',
      ...notificationService.buildNotification('task_digest', { text }),
    }).catch((err) => logger.error(`Task digest cron: ${err.message}`));
    sent += 1;
  }
  if (sent) logger.info(`Task digest cron: ${sent} leads`);
  return sent;
};

const run = (name, fn) => async () => {
  try { await fn(); } catch (err) { logger.error(`${name} failed`, { error: err.message }); }
};

export const startTaskEscalationCron = () => {
  cron.schedule('0 10 * * *', run('Task overdue cron', sendOverdueEscalations), { timezone: 'Asia/Kolkata' });
  cron.schedule('0 9 * * 1', run('Task digest cron', sendTeamDigests), { timezone: 'Asia/Kolkata' });
  logger.info('Task escalation cron: overdue daily 10:00 IST, team digest Mondays 09:00 IST');
};
