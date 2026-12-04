import mongoose from 'mongoose';
import ApiError from '../../utils/ApiError.js';
import * as meetingRepository from './meeting.repository.js';
import * as notificationService from '../notifications/notification.service.js';
import { sendMeetingEmail } from '../../services/emailService.js';
import { generateMeetLink } from '../../services/zohoMeetService.js';
import { ROLES } from '../../constants/index.js';

const STAFF_ROLES = [ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.HR, ROLES.EMPLOYEE];
const MAX_SERIES_OCCURRENCES = 60;

function computeDuration(startTime, endTime) {
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  return (eh * 60 + em) - (sh * 60 + sm);
}

// The meeting's attendees who are active staff + the linked client's email (client has no login, email only).
// Only attendees hear about a meeting — never the whole staff, not even the organizer unless invited.
export const getMeetingContacts = async (meeting) => {
  const User = (await import('../auth/auth.model.js')).default;
  const staff = await User.find({
    _id: { $in: meeting.attendees || [] },
    role: { $in: STAFF_ROLES },
    isActive: true,
  }).select('_id name email');
  let clientEmail = null;
  if (meeting.client) {
    const Client = (await import('../clients/client.model.js')).default;
    const clientId = typeof meeting.client === 'object' ? meeting.client._id : meeting.client;
    const client = await Client.findById(clientId).select('email');
    clientEmail = client?.email || null;
  }
  return { staff, clientEmail };
};

// "Meeting Scheduled" (in-app, push, email) to these attendees, never to whoever made the change.
// A new meeting also emails the linked client and gets its one Cliq post; an edit only tells the people it added.
const notifyScheduled = async (meeting, attendeeIds, user, { isNew = false } = {}) => {
  const recipients = attendeeIds.map(String).filter((id) => id !== String(user._id));
  notificationService.createAndSendBulk(recipients, {
    referenceId: meeting._id,
    referenceModel: 'Meeting',
    actionBy: user._id,
    link: `/meetings/${meeting._id}`,
    channels: { inApp: true, email: false, cliq: isNew },
    ...notificationService.buildNotification('meeting_scheduled', { meetingTitle: meeting.title, date: meeting.date }),
  }).catch(() => {});

  const { staff, clientEmail } = await getMeetingContacts({ attendees: recipients, client: isNew ? meeting.client : null });
  await Promise.allSettled([
    ...staff.map((s) => sendMeetingEmail(s.email, meeting, 'scheduled')),
    clientEmail ? sendMeetingEmail(clientEmail, meeting, 'scheduled') : null,
  ].filter(Boolean));
};

const toMinutes = (time) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

// ponytail: bounded expansion (max 60) — never lets a series explode the DB.
const expandSeriesDates = (startDate, recurrence) => {
  const { type, interval = 1, occurrences, endDate } = recurrence;
  const dates = [new Date(startDate)];
  const cap = Math.min(occurrences || MAX_SERIES_OCCURRENCES, MAX_SERIES_OCCURRENCES);
  const stopAt = endDate ? new Date(endDate) : null;

  const add = (d) => {
    if (stopAt && d > stopAt) return null;
    if (dates.length >= cap) return null;
    return d;
  };

  let cursor = new Date(startDate);
  while (true) {
    if (dates.length >= cap) break;
    if (type === 'daily') cursor = new Date(cursor.setDate(cursor.getDate() + interval));
    else if (type === 'weekly') cursor = new Date(cursor.setDate(cursor.getDate() + 7 * interval));
    else if (type === 'monthly') cursor = new Date(cursor.setMonth(cursor.getMonth() + interval));

    if (stopAt && cursor > stopAt) break;
    const next = add(cursor);
    if (!next) break;
    dates.push(new Date(cursor));
  }
  return dates;
};

// A conflict is another non-cancelled meeting on the same date whose time
// window overlaps and which shares any person (attendee or creator).
const findConflicts = async ({ date, startTime, endTime, people, excludeId }) => {
  const candidates = await meetingRepository.findConflicting(date, excludeId);
  return candidates.filter((m) => {
    if (!overlaps(toMinutes(startTime), toMinutes(endTime), toMinutes(m.startTime), toMinutes(m.endTime))) {
      return false;
    }
    const mPeople = [String(m.createdBy), ...(m.attendees || []).map((a) => String(a))];
    return people.some((p) => mPeople.includes(p));
  });
};

export const createMeeting = async (data, user, clientProfile) => {
  const duration = computeDuration(data.startTime, data.endTime);
  if (duration <= 0) {
    throw ApiError.badRequest('End time must be after start time');
  }

  if (clientProfile) {
    data.client = clientProfile._id;
    data.lead = null;
    delete data.recurrence;
    if (data.actionItems?.length) {
      throw ApiError.badRequest('Action items are managed by staff only');
    }
  } else if (data.client) {
    const { default: Client, DELETED_CLIENT_MESSAGE } = await import('../clients/client.model.js');
    const linked = await Client.findById(data.client).select('isDeleted');
    if (linked?.isDeleted) throw ApiError.badRequest(DELETED_CLIENT_MESSAGE);
  }

  const attendees = [...new Set((data.attendees || []).map((a) => a.toString()))];
  const people = [...new Set([user._id.toString(), ...attendees])];

  if (clientProfile && attendees.length > 0) {
    const User = (await import('../auth/auth.model.js')).default;
    const staffCount = await User.countDocuments({
      _id: { $in: attendees },
      role: { $in: STAFF_ROLES },
    });
    if (staffCount !== attendees.length) {
      throw ApiError.badRequest('Attendees must be CRM staff members');
    }
  }

  const conflicts = await findConflicts({
    date: new Date(data.date),
    startTime: data.startTime,
    endTime: data.endTime,
    people,
  });
  if (conflicts.length > 0) {
    throw ApiError.conflict(
      `Time conflict with: ${conflicts.map((c) => c.title).join(', ')} (${conflicts[0].startTime}-${conflicts[0].endTime})`,
    );
  }

  const { recurrence } = data;
  // deliberate: no auto-generate on create — office meetings have no link
  const meetLink = data.meetingLink || '';

  const buildPayload = (date, occurrenceIndex, seriesId) => ({
    title: data.title,
    date: new Date(date),
    startTime: data.startTime,
    endTime: data.endTime,
    meetingLink: meetLink || '',
    location: data.location || '',
    notes: data.notes || '',
    recordingLink: data.recordingLink || '',
    lead: data.lead || null,
    client: data.client || null,
    brand: data.brand || null,
    attendees,
    createdBy: user._id,
    status: data.status || 'scheduled',
    seriesId: seriesId || null,
    seriesType: recurrence?.type || 'none',
    occurrenceIndex: occurrenceIndex || 0,
  });

  const isRecurring = recurrence && recurrence.type !== 'none';

  if (isRecurring) {
    const dates = expandSeriesDates(data.date, recurrence);
    const seriesId = new mongoose.Types.ObjectId();
    const created = [];
    for (let i = 0; i < dates.length; i += 1) {
      if (i > 0) {
        const conflicts = await findConflicts({
          date: dates[i],
          startTime: data.startTime,
          endTime: data.endTime,
          people,
        });
        if (conflicts.length > 0) {
          throw ApiError.conflict(
            `Recurring meeting clashes on ${dates[i].toISOString().split('T')[0]} with: ${conflicts.map((c) => c.title).join(', ')}`,
          );
        }
      }
      const datePayload = buildPayload(dates[i], i, seriesId);
      if (data.actionItems?.length) {
        datePayload.actionItems = data.actionItems.map((item) => ({
          text: item.text,
          assignee: item.assignee || null,
          dueDate: item.dueDate ? new Date(item.dueDate) : null,
        }));
      }
      created.push(await meetingRepository.create(datePayload));
    }

    await notifyScheduled(created[0], attendees, user, { isNew: true });
    return { meetings: created, seriesId, count: created.length };
  }

  const payload = buildPayload(data.date, 0, null);
  if (data.actionItems?.length) {
    payload.actionItems = data.actionItems.map((item) => ({
      text: item.text,
      assignee: item.assignee || null,
      dueDate: item.dueDate ? new Date(item.dueDate) : null,
    }));
  }

  const meeting = await meetingRepository.create(payload);
  await notifyScheduled(meeting, attendees, user, { isNew: true });
  return meeting;
};

export const getMeetings = async (query, user, clientProfile) => {
  const { page, limit, sortBy, sortOrder, ...filters } = query;

  const options = { page, limit, sortBy, sortOrder };
  if (clientProfile) {
    options.accessFilter = {
      $or: [{ client: clientProfile._id }, { attendees: user._id }],
    };
  }

  return meetingRepository.findAll(filters, options);
};

export const getMeetingById = async (id, user, clientProfile) => {
  const meeting = await meetingRepository.findById(id);
  if (!meeting) {
    throw ApiError.notFound('Meeting not found');
  }

  if (clientProfile) {
    const clientId = String(meeting.client?._id || meeting.client || '');
    const isClientMeeting = clientId === String(clientProfile._id);
    const isAttendee = (meeting.attendees || []).some(
      (a) => String(a._id || a) === String(user._id),
    );
    if (!isClientMeeting && !isAttendee) {
      throw ApiError.forbidden('You do not have access to this meeting');
    }
  }

  return meeting;
};

export const generateLinkPreview = async (data) => {
  if (data.provider === 'google') {
    return process.env.GOOGLE_MEET_DEFAULT_URL || 'https://meet.google.com/agw-dnrs-jfv';
  }

  const link = await generateMeetLink({
    title: data.title,
    date: data.date,
    startTime: data.startTime,
    endTime: data.endTime,
    attendees: [],
  });
  if (!link) {
    throw ApiError.badRequest(
      'Could not generate a Zoho Meeting link. Connect Zoho Meetings in Settings first.',
    );
  }
  return link;
};

export const regenerateMeetLink = async (id) => {
  const meeting = await meetingRepository.findById(id);
  if (!meeting) {
    throw ApiError.notFound('Meeting not found');
  }
  const link = await generateMeetLink({
    title: meeting.title,
    date: meeting.date,
    startTime: meeting.startTime,
    endTime: meeting.endTime,
    attendees: [],
  });
  if (!link) {
    throw ApiError.badRequest(
      'No meeting provider configured. Connect Zoho Meetings in Settings, or paste a link manually.',
    );
  }
  return meetingRepository.updateById(id, { meetingLink: link });
};

export const updateMeeting = async (id, data, user) => {
  const meeting = await meetingRepository.findById(id);
  if (!meeting) {
    throw ApiError.notFound('Meeting not found');
  }

  const updateData = { ...data };
  if (data.date) updateData.date = new Date(data.date);

  if (data.startTime && data.endTime) {
    const duration = computeDuration(data.startTime, data.endTime);
    if (duration <= 0) {
      throw ApiError.badRequest('End time must be after start time');
    }
  }

  if (data.date || data.startTime || data.endTime || data.attendees) {
    const attendees = data.attendees
      ? [...new Set(data.attendees.map((a) => a.toString()))]
      : [...new Set((meeting.attendees || []).map((a) => String(a._id || a)))];
    const people = [...new Set([String(meeting.createdBy._id || meeting.createdBy), ...attendees])];

    const conflicts = await findConflicts({
      date: data.date ? new Date(data.date) : meeting.date,
      startTime: data.startTime || meeting.startTime,
      endTime: data.endTime || meeting.endTime,
      people,
      excludeId: id,
    });
    if (conflicts.length > 0) {
      throw ApiError.conflict(
        `Time conflict with: ${conflicts.map((c) => c.title).join(', ')} (${conflicts[0].startTime}-${conflicts[0].endTime})`,
      );
    }

    if (data.attendees) updateData.attendees = attendees;
  }

  if (data.actionItems) {
    updateData.actionItems = data.actionItems.map((item) => ({
      text: item.text,
      assignee: item.assignee || null,
      dueDate: item.dueDate ? new Date(item.dueDate) : null,
      status: item.status || 'pending',
    }));
  }

  const updated = await meetingRepository.updateById(id, updateData);

  // People added to a still-scheduled meeting get the same "Meeting Scheduled" notice as at creation.
  if (updateData.attendees && updated?.status === 'scheduled') {
    const before = new Set((meeting.attendees || []).map((a) => String(a._id || a)));
    const added = updateData.attendees.filter((a) => !before.has(a));
    if (added.length) await notifyScheduled(updated, added, user);
  }
  return updated;
};

export const updateMeetingNotes = async (id, notes) => {
  const meeting = await meetingRepository.findById(id);
  if (!meeting) {
    throw ApiError.notFound('Meeting not found');
  }

  return meetingRepository.updateNotesById(id, notes);
};

export const deleteMeeting = async (id, { allSeries = false } = {}, user, clientProfile) => {
  const meeting = await meetingRepository.findById(id);
  if (!meeting) {
    throw ApiError.notFound('Meeting not found');
  }
  if (clientProfile) {
    const createdById = String(meeting.createdBy?._id || meeting.createdBy || '');
    if (createdById !== String(user._id)) {
      throw ApiError.forbidden('You can only cancel meetings you created');
    }
    if (allSeries) {
      throw ApiError.badRequest('You cannot cancel a recurring series from the portal');
    }
  }
  if (allSeries && meeting.seriesId) {
    return { deleted: await meetingRepository.deleteSeries(meeting.seriesId) };
  }
  await meetingRepository.deleteById(id);
  return { deleted: 1 };
};

export const addActionItem = async (id, data) => {
  const meeting = await meetingRepository.findById(id);
  if (!meeting) {
    throw ApiError.notFound('Meeting not found');
  }

  return meetingRepository.addActionItem(id, {
    text: data.text,
    assignee: data.assignee || null,
    dueDate: data.dueDate ? new Date(data.dueDate) : null,
  });
};

export const updateActionItem = async (id, itemId, data) => {
  const meeting = await meetingRepository.findById(id);
  if (!meeting) {
    throw ApiError.notFound('Meeting not found');
  }

  const item = meeting.actionItems.find((i) => i._id.toString() === itemId);
  if (!item) {
    throw ApiError.notFound('Action item not found');
  }

  const updateData = { ...data };
  if (data.dueDate) updateData.dueDate = new Date(data.dueDate);
  else if (data.dueDate === null || data.dueDate === '') updateData.dueDate = null;

  return meetingRepository.updateActionItem(id, itemId, updateData);
};

export const removeActionItem = async (id, itemId) => {
  const meeting = await meetingRepository.findById(id);
  if (!meeting) {
    throw ApiError.notFound('Meeting not found');
  }

  const item = meeting.actionItems.find((i) => i._id.toString() === itemId);
  if (!item) {
    throw ApiError.notFound('Action item not found');
  }

  return meetingRepository.removeActionItem(id, itemId);
};

export const convertActionItemToTask = async (id, itemId, data, user) => {
  const meeting = await meetingRepository.findById(id);
  if (!meeting) {
    throw ApiError.notFound('Meeting not found');
  }

  const item = meeting.actionItems.find((i) => i._id.toString() === itemId);
  if (!item) {
    throw ApiError.notFound('Action item not found');
  }

  if (item.convertedToTask) {
    throw ApiError.conflict('This action item has already been converted to a task');
  }

  const assignedTo = item.assignee?._id || item.assignee || data.assignedTo;
  const dueDate = item.dueDate || data.dueDate;
  if (!assignedTo) throw ApiError.badRequest('Select an assignee before converting this action item');
  if (!dueDate) throw ApiError.badRequest('Select a deadline before converting this action item');

  const taskService = await import('../tasks/task.service.js');
  const task = await taskService.createTask(
    {
      title: item.text,
      project: data.projectId,
      assignedTo,
      dueDate,
      tags: ['meeting-action'],
    },
    user,
  );

  const updated = await meetingRepository.markActionItemConverted(id, itemId, task._id, { assignee: assignedTo, dueDate });
  return { task, meeting: updated };
};

const SCHEDULERS = [ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD];
const to12h = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

// Employee asks an admin/manager for a meeting. Nothing is stored: the assignee gets a notification whose link
// opens the schedule form with the title, day, time and the requester as attendee already filled in.
export const requestMeeting = async ({ title, assignee, date, startTime, note }, user) => {
  const User = (await import('../auth/auth.model.js')).default;
  const target = await User.findOne({ _id: assignee, role: { $in: SCHEDULERS }, isActive: true }).select('_id name');
  if (!target) throw ApiError.badRequest('Pick an admin or manager to schedule it');

  const when = [
    date && new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }),
    startTime && to12h(startTime),
  ].filter(Boolean).join(', ');
  const params = new URLSearchParams({ title, attendee: String(user._id), ...(date && { date }), ...(startTime && { startTime }) });
  const notif = notificationService.buildNotification('meeting_requested', { requester: user.name, title, when, note });

  await notificationService.createAndSend({
    recipient: target._id,
    referenceId: user._id,
    referenceModel: 'User',
    actionBy: user._id,
    link: `/meetings/new?${params}`,
    dedup: false, // two different requests in a row are two notifications
    ...notif,
  });
  return { _id: target._id, name: target.name };
};
