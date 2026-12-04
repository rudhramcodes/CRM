import Task from './task.model.js';
import User from '../auth/auth.model.js';
import Team from '../teams/team.model.js';
import ApiError from '../../utils/ApiError.js';
import { istDay } from './task.dashboard.js';

const DAY = 86400000;
const HOUR = 3600000;
const str = (x) => String(x?._id || x || '');
const ADMIN_LIKE = ['super_admin', 'admin', 'hr'];
const STAFF = ['super_admin', 'admin', 'hr', 'team_lead', 'employee'];
const round1 = (n) => Math.round(n * 10) / 10;
const avg = (xs) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
// The IST day "YYYY-MM-DD" starts at; to is inclusive.
const dayStart = (ymd) => new Date(`${ymd}T00:00:00+05:30`);

// Whose numbers this person may see: admins and HR everyone (or one team), a lead their teams' people, anyone else only themself.
const peopleFor = async (user, team) => {
  const adminLike = ADMIN_LIKE.includes(user.role);
  if (adminLike && !team) return (await User.find({ role: { $in: STAFF }, isActive: { $ne: false } }).select('_id').lean()).map(str);
  const teams = await Team.find(adminLike ? { _id: team } : { lead: user._id, ...(team ? { _id: team } : {}) }).select('lead members').lean();
  if (team && !teams.length) throw ApiError.forbidden('You can only see the teams you lead');
  return [...new Set([...(team ? [] : [str(user)]), ...teams.flatMap((t) => [t.lead, ...(t.members || [])]).filter(Boolean).map(str)])];
};

// Late = finished after the end of the IST day it was due. Delay in days, 0 when on time.
const delayDays = (t) => (t.dueDate ? Math.max(0, (t.completedAt - (istDay(t.dueDate).getTime() + DAY)) / DAY) : 0);

// One person's figures from the tasks they own (assigned, done, open) and review (reviews).
const figures = ({ assigned = [], done = [], open = [], reviews = [] }, now = new Date()) => {
  const late = done.filter((t) => delayDays(t) > 0);
  const today = istDay(now);
  return {
    assigned: assigned.length,
    done: done.length,
    onTimePct: done.length ? Math.round(((done.length - late.length) / done.length) * 100) : null,
    late: late.length,
    avgDelayDays: avg(late.map(delayDays)), // of the late ones: how late, on average
    reviews: reviews.length,
    avgReviewHours: avg(reviews.map((t) => (t.completedAt - t.reviewRequestedAt) / HOUR)),
    hoursLogged: round1(done.reduce((a, t) => a + (t.totalLoggedHours || t.actualHours || 0), 0)),
    hoursEstimated: round1(done.reduce((a, t) => a + (t.estimatedHours || 0), 0)),
    open: open.length,
    overdue: open.filter((t) => t.dueDate && t.dueDate < today).length,
  };
};

const SELECT = 'assignedTo reviewer createdBy dueDate completedAt reviewRequestedAt estimatedHours actualHours totalLoggedHours createdAt';
// Owner only: helpers' work is not on their scorecard (the owner answers for the task).
const load = async (people, from, to) => {
  const range = { $gte: from, $lt: to };
  const [assigned, done, open, reviewed] = await Promise.all([
    Task.find({ assignedTo: { $in: people }, createdAt: range }).select(SELECT).lean(),
    Task.find({ assignedTo: { $in: people }, status: 'done', completedAt: range }).select(SELECT).lean(),
    Task.find({ assignedTo: { $in: people }, status: { $ne: 'done' } }).select(SELECT).lean(),
    Task.find({
      status: 'done', completedAt: range, reviewRequestedAt: { $ne: null },
      $or: [{ reviewer: { $in: people } }, { reviewer: null, createdBy: { $in: people } }],
    }).select(SELECT).lean(),
  ]);
  const reviewerOf = (t) => str(t.reviewer || t.createdBy);
  // Approving your own task is not a review.
  const reviews = reviewed.filter((t) => reviewerOf(t) !== str(t.assignedTo));
  return { assigned, done, open, reviews, reviewerOf };
};

const by = (list, id, key = (t) => str(t.assignedTo)) => list.filter((t) => key(t) === id);

// GET /tasks/report?from=YYYY-MM-DD&to=YYYY-MM-DD&team=  (default: the last 30 days)
export const taskReport = async (user, { from, to, team } = {}, now = new Date()) => {
  const end = to ? new Date(dayStart(to).getTime() + DAY) : new Date(istDay(now).getTime() + DAY);
  const start = from ? dayStart(from) : new Date(end.getTime() - 30 * DAY);
  const people = await peopleFor(user, team);
  const data = await load(people, start, end);
  const users = await User.find({ _id: { $in: people } }).select('name avatar role').sort('name').lean();
  const rows = users.map((u) => {
    const id = str(u);
    return {
      user: u,
      ...figures({ assigned: by(data.assigned, id), done: by(data.done, id), open: by(data.open, id), reviews: by(data.reviews, id, data.reviewerOf) }, now),
    };
  }).filter((r) => r.assigned || r.done || r.open || r.reviews);
  return { from: start, to: end, total: figures(data, now), rows };
};

// GET /tasks/report/:userId: one person's last 8 weeks (Monday to Sunday, IST), oldest first.
export const taskScorecard = async (user, userId, now = new Date()) => {
  const allowed = await peopleFor(user);
  if (!allowed.includes(String(userId))) throw ApiError.forbidden('You can only see your own numbers or your team\'s');
  const person = await User.findById(userId).select('name avatar role').lean();
  if (!person) throw ApiError.notFound('Person not found');
  const today = istDay(now);
  const dow = new Date(`${today.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}T00:00:00Z`).getUTCDay(); // IST weekday, 0 = Sunday
  const thisMonday = new Date(today.getTime() - ((dow + 6) % 7) * DAY);
  const start = new Date(thisMonday.getTime() - 7 * 7 * DAY);
  const end = new Date(thisMonday.getTime() + 7 * DAY);
  const data = await load([String(userId)], start, end);
  const inWeek = (d, w) => d >= w && d < new Date(w.getTime() + 7 * DAY);
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const w = new Date(start.getTime() + i * 7 * DAY);
    const done = data.done.filter((t) => inWeek(t.completedAt, w));
    const late = done.filter((t) => delayDays(t) > 0).length;
    return { start: w, assigned: data.assigned.filter((t) => inWeek(t.createdAt, w)).length, done: done.length, onTime: done.length - late, late };
  });
  return { user: person, weeks, total: figures(data, now) };
};
