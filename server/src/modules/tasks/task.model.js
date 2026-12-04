import mongoose from 'mongoose';
import { TASK_STATUS, TASK_PRIORITY } from '../../constants/index.js';

const commentSchema = new mongoose.Schema(
  {
    text: { type: String, trim: true, default: '' }, // may be empty when the message is only files
    files: [{ _id: false, url: String, fileId: String, name: String, mime: String, size: Number }],
    replyTo: { type: mongoose.Schema.Types.ObjectId }, // another comment on the same task
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { _id: true, timestamps: true },
);

const activitySchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    field: String,
    oldValue: String,
    newValue: String,
    reason: { type: String, trim: true },
    performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: true, timestamps: true },
);

const timeEntrySchema = new mongoose.Schema(
  {
    date: { type: Date, required: true },
    hours: { type: Number, required: true, min: 0.25 },
    description: { type: String, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: true },
);

const checklistSchema = new mongoose.Schema(
  {
    text: { type: String, required: true },
    checked: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: true },
);

const taskSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Task title is required'],
      trim: true,
      minlength: 2,
      maxlength: 200,
    },
    description: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: Object.values(TASK_STATUS),
      default: TASK_STATUS.TODO,
    },
    priority: {
      type: String,
      enum: Object.values(TASK_PRIORITY),
      default: TASK_PRIORITY.MEDIUM,
    },
    // Require new assignments without blocking unrelated edits to legacy tasks before A4.
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId, ref: 'User',
      required() { return this.isNew || this.isModified?.('assignedTo'); },
    },
    // assignedTo is the owner; helpers work on the same task (web app reads assignedTo only).
    helpers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project' },
    // ponytail: milestone lives embedded in Project.milestones; store its subdoc _id only
    milestone: { type: mongoose.Schema.Types.ObjectId },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    dueDate: { type: Date, required() { return this.isNew || this.isModified?.('dueDate'); } },
    startDate: Date,
    completedAt: Date,
    // Review: who approves, and the 1-working-hour clock (see utils/workingHours.js)
    reviewer: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewRequestedAt: Date,
    reviewDueAt: Date,
    reviewNote: { type: String, trim: true, default: '' },
    reviewNudges: { type: Number, default: 0 }, // 1 = reminder sent, 2 = late alert sent
    dueSoonSentFor: Date, // the due date the "due soon" alert was last sent for
    overdueLevel: { type: Number, default: 0 }, // 1 = leads + assigner told (+1 day late), 2 = admins told (+3 days)
    overdueFor: Date, // the due date overdueLevel belongs to; a new due date starts over
    estimatedHours: { type: Number, default: 0 },
    actualHours: { type: Number, default: 0 },
    totalLoggedHours: { type: Number, default: 0 },
    order: { type: Number, default: 0 },
    tags: [String],

    parent: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    dependsOn: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }],
    blockedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }],
    watchers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],

    checklists: [checklistSchema],
    checklistProgress: { type: Number, default: 0 },
    // How far along the doer says it is (25/50/75...). With a checklist, the checklist % is shown instead.
    progress: { type: Number, min: 0, max: 100, default: 0 },

    timeEntries: [timeEntrySchema],
    activeTimers: [{
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      startedAt: { type: Date, required: true },
    }],

    recurring: {
      enabled: { type: Boolean, default: false },
      frequency: { type: String, enum: ['daily', 'weekly', 'monthly', 'custom'] },
      interval: { type: Number, default: 1 },
      daysOfWeek: [Number],
      dayOfMonth: Number,
      cronExpression: String,
      endDate: Date,
      maxOccurrences: Number,
      nextOccurrence: Date,
      templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task' },
    },

    attachments: [{
      fileName: String,
      fileUrl: String,
      fileType: String,
      fileSize: Number,
      uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    }],

    sprint: { type: mongoose.Schema.Types.ObjectId, ref: 'Sprint' },

    comments: [commentSchema],
    activities: [activitySchema],

    customFields: [{
      fieldId: String,
      value: mongoose.Schema.Types.Mixed,
    }],
  },
  { timestamps: true },
);

taskSchema.index({ status: 1 });
taskSchema.index({ priority: 1 });
taskSchema.index({ assignedTo: 1 });
taskSchema.index({ helpers: 1 });
taskSchema.index({ project: 1 });
taskSchema.index({ dueDate: 1 });
taskSchema.index({ createdAt: -1 });
taskSchema.index({ status: 1, order: 1 });
taskSchema.index({ parent: 1 });
taskSchema.index({ dependsOn: 1 });
taskSchema.index({ watchers: 1 });
taskSchema.index({ tags: 1 });
taskSchema.index({ sprint: 1 });
taskSchema.index({ status: 1, reviewDueAt: 1 });
taskSchema.index({ reviewer: 1, status: 1 });

const Task = mongoose.model('Task', taskSchema);
export default Task;
