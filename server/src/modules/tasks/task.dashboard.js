import Task from './task.model.js';
import User from '../auth/auth.model.js';
import Team from '../teams/team.model.js';
import ApiError from '../../utils/ApiError.js';
import { visibleFilter } from './task.service.js';

const DAY = 86400000;
// Start of the IST calendar day that holds d (the studio runs on IST).
export const istDay = (d = new Date()) => new Date(`${new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}T00:00:00+05:30`);
const ymd = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const str = (x) => String(x?._id || x || '');
const peopleOf = (t) => [...new Set([t.assignedTo, ...(t.helpers || [])].filter(Boolean).map(str))];
const ADMIN_LIKE = ['super_admin', 'admin', 'hr'];

// Task dashboard numbers for one scope:
//   me      work I own, help on or gave someone
//   team    the same for everyone in the team(s) I lead (?team= picks one; admins and HR may pick any team)
//   all     everything I can see (admins and HR: the whole company)
// Always inside visibleFilter, so nobody counts tasks they can't open.
// shortcut: loads open + last-7-days-done tasks and counts in JS; fine for one studio, move to $facet if tasks reach ~50k.
export const taskDashboard = async (user, { scope, team } = {}) => {
  const me = str(user);
  const isAdminLike = ADMIN_LIKE.includes(user.role);
  const led = await Team.find(isAdminLike && team ? { _id: team } : { lead: user._id }).select('name lead members').lean();
  scope = scope || (isAdminLike ? 'all' : led.length ? 'team' : 'me');

  let people = null;
  let teams = [];
  if (scope === 'me') people = [me];
  if (scope === 'team') {
    teams = team ? led.filter((t) => str(t) === String(team)) : led;
    if (team && !teams.length) throw ApiError.forbidden('You can only see the teams you lead');
    people = [...new Set(teams.flatMap((t) => [t.lead, ...(t.members || [])]).filter(Boolean).map(str))];
  }

  const now = new Date();
  const today = istDay(now);
  const weekAgo = new Date(today.getTime() - 6 * DAY);
  const and = [{ $or: [{ status: { $ne: 'done' } }, { completedAt: { $gte: weekAgo } }] }];
  const visible = await visibleFilter(user);
  if (visible) and.push(visible);
  // Owner, helper or the one who gave it: work I gave another team counts for me, my team and theirs.
  if (people) and.push({ $or: [{ assignedTo: { $in: people } }, { helpers: { $in: people } }, { createdBy: { $in: people } }] });
  const tasks = await Task.find({ $and: and })
    .select('status dueDate completedAt assignedTo helpers reviewer createdBy reviewDueAt updatedAt').lean();

  const tomorrow = new Date(today.getTime() + DAY);
  const weekOut = new Date(today.getTime() + 7 * DAY);
  const open = tasks.filter((t) => t.status !== 'done');
  const done = tasks.filter((t) => t.status === 'done');
  const isOverdue = (t) => t.status !== 'done' && t.dueDate && t.dueDate < today;
  const onTime = done.filter((t) => !t.dueDate || t.completedAt < new Date(istDay(t.dueDate).getTime() + DAY));

  const kpis = {
    open: open.length,
    overdue: open.filter(isOverdue).length,
    dueToday: open.filter((t) => t.dueDate >= today && t.dueDate < tomorrow).length,
    dueWeek: open.filter((t) => t.dueDate >= today && t.dueDate < weekOut).length,
    toReview: open.filter((t) => t.status === 'review' && (str(t.reviewer) === me || (!t.reviewer && str(t.createdBy) === me))).length,
    doneWeek: done.length,
    onTimePct: done.length ? Math.round((onTime.length / done.length) * 100) : null,
  };
  const alerts = {
    overdue: kpis.overdue,
    lateReviews: open.filter((t) => t.status === 'review' && t.reviewDueAt && t.reviewDueAt < now).length,
    stuck: open.filter((t) => t.status !== 'review' && t.updatedAt < new Date(now.getTime() - 3 * DAY)).length,
    unassigned: open.filter((t) => !t.assignedTo).length,
  };
  const days = Array.from({ length: 7 }, (_, i) => {
    const from = new Date(today.getTime() + i * DAY);
    const to = new Date(from.getTime() + DAY);
    return { date: ymd(from), count: open.filter((t) => t.dueDate >= from && t.dueDate < to).length };
  });

  // Workload per person (owner or helper).
  const rows = new Map();
  const row = (id) => rows.get(id) || rows.set(id, { open: 0, overdue: 0, doneWeek: 0 }).get(id);
  for (const t of tasks) {
    for (const id of peopleOf(t)) {
      if (people && !people.includes(id)) continue; // a helper from another team isn't this team's load
      const r = row(id);
      if (t.status === 'done') r.doneWeek += 1;
      else { r.open += 1; if (isOverdue(t)) r.overdue += 1; }
    }
  }
  const users = await User.find({ _id: { $in: [...rows.keys()] } }).select('name avatar role').lean();
  const byId = new Map(users.map((u) => [str(u), u]));
  const workload = [...rows].map(([id, r]) => ({ user: byId.get(id) || { _id: id, name: 'Unknown' }, ...r }))
    .sort((a, b) => b.overdue - a.overdue || b.open - a.open)
    .slice(0, 30);

  // Team comparison: the whole company view only.
  let teamRows = [];
  if (scope === 'all' && isAdminLike) {
    const all = await Team.find().select('name lead members').sort('name').lean();
    teamRows = all.map((t) => {
      const ids = new Set([t.lead, ...(t.members || [])].filter(Boolean).map(str));
      const mine = tasks.filter((x) => [...peopleOf(x), str(x.createdBy)].some((id) => ids.has(id))); // same rule as the team view
      return { _id: t._id, name: t.name, open: mine.filter((x) => x.status !== 'done').length, overdue: mine.filter(isOverdue).length, doneWeek: mine.filter((x) => x.status === 'done').length };
    });
  }

  return { scope, team: teams.length === 1 ? { _id: teams[0]._id, name: teams[0].name } : null, kpis, alerts, days, workload, teams: teamRows };
};
