import { z } from 'zod';
import { TASK_STATUS, TASK_PRIORITY } from '../../constants/index.js';

const statusValues = Object.values(TASK_STATUS);
const priorityValues = Object.values(TASK_PRIORITY);
const assigneeSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Please select an assignee');
const dueDateSchema = z.union([z.string().min(1, 'Task deadline is required'), z.date()]).pipe(z.coerce.date());

export const createTaskSchema = z.object({
  title: z.string().min(2).max(200),
  description: z.string().optional().default(''),
  // A new task starts as To Do or In Progress; review and done go through their own steps.
  status: z.enum([TASK_STATUS.TODO, TASK_STATUS.IN_PROGRESS]).optional().default(TASK_STATUS.TODO),
  priority: z.enum(priorityValues).optional().default(TASK_PRIORITY.MEDIUM),
  assignedTo: assigneeSchema,
  helpers: z.array(assigneeSchema).max(30).optional().default([]),
  // One task per person instead of one shared task
  copyForEach: z.boolean().optional(),
  project: z.string().optional(),
  milestone: z.string().optional(),
  dueDate: dueDateSchema,
  startDate: z.coerce.date().optional(),
  estimatedHours: z.number().min(0).optional().default(0),
  tags: z.array(z.string()).optional().default([]),
  parent: z.string().optional(),
  dependsOn: z.array(z.string()).optional().default([]),
  recurring: z.object({
    enabled: z.boolean(),
    frequency: z.enum(['daily', 'weekly', 'monthly', 'custom']).optional(),
    interval: z.number().optional(),
  }).optional(),
});

export const updateTaskSchema = z.object({
  reason: z.string().trim().max(2000).optional(),
  // Submit-for-review note, or the reviewer's "what to change" note
  note: z.string().trim().max(2000).optional(),
  requestChanges: z.boolean().optional(),
  progress: z.number().int().min(0).max(100).optional(),
  reviewer: assigneeSchema.optional(),
  title: z.string().min(2).max(200).optional(),
  description: z.string().optional(),
  status: z.enum(statusValues).optional(),
  priority: z.enum(priorityValues).optional(),
  assignedTo: assigneeSchema.optional(),
  helpers: z.array(assigneeSchema).max(30).optional(),
  project: z.string().nullable().optional(),
  milestone: z.string().nullable().optional(),
  dueDate: dueDateSchema.optional(),
  startDate: z.coerce.date().nullable().optional(),
  estimatedHours: z.number().min(0).optional(),
  actualHours: z.number().min(0).optional(),
  tags: z.array(z.string()).optional(),
  parent: z.string().nullable().optional(),
  dependsOn: z.array(z.string()).optional(),
  order: z.number().optional(),
  recurring: z.object({
    enabled: z.boolean(),
    frequency: z.enum(['daily', 'weekly', 'monthly', 'custom']).optional(),
    interval: z.number().optional(),
  }).optional(),
});

// Sort only by these (optionally "-" for newest first): an open sort lets a caller order by hidden fields and infer them.
const TASK_SORT_FIELDS = ['createdAt', 'updatedAt', 'dueDate', 'startDate', 'reviewDueAt', 'completedAt', 'priority', 'status', 'title'];
const taskSort = z.string().refine((v) => TASK_SORT_FIELDS.includes(v.replace(/^-/, '')), 'Unknown sort field');

export const tasksQuerySchema = z.object({
  search: z.string().optional(),
  status: z.string().optional(),
  priority: z.string().optional(),
  assignedTo: z.string().optional(),
  project: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid project id').or(z.literal('')).optional(),
  tags: z.string().optional(),
  dueDateFrom: z.string().optional(),
  dueDateTo: z.string().optional(),
  parent: z.string().optional(),
  reviewer: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  team: z.string().regex(/^[a-f\d]{24}(,[a-f\d]{24})*$/i, 'Invalid team id').optional(), // one or more team ids: tasks their people own, help on or gave
  involves: z.string().regex(/^[a-f\d]{24}$/i).optional(), // owns, helps on or gave it (dashboard "Mine")
  open: z.enum(['true', 'false']).optional(), // true: everything not done yet
  doneSince: z.string().optional(), // done on or after this date (My Day's "Done today")
  sort: taskSort.optional().default('-createdAt'),
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
});

export const addDependencySchema = z.object({
  dependsOn: z.array(z.string()).min(1, 'At least one dependency required'),
});

export const addTimeEntrySchema = z.object({
  date: z.string().datetime(),
  hours: z.number().min(0.25).max(24),
  description: z.string().optional().default(''),
});

export const addChecklistSchema = z.object({
  text: z.string().min(1).max(500),
});

export const updateChecklistSchema = z.object({
  text: z.string().min(1).max(500).optional(),
  checked: z.boolean().optional(),
});

export const reorderChecklistSchema = z.object({
  orderedIds: z.array(z.string()).min(1),
});

export const reorderTasksSchema = z.object({
  status: z.enum(statusValues),
  orderedIds: z.array(z.string()).min(1),
});

export const bulkUpdateSchema = z.object({
  ids: z.array(z.string()).min(1),
  data: z.object({
    status: z.enum(statusValues).optional(),
    priority: z.enum(priorityValues).optional(),
    assignedTo: assigneeSchema.optional(),
    tags: z.array(z.string()).optional(),
  }),
});

export const addCommentSchema = z.object({
  text: z.string().trim().max(5000).optional().default(''),
  replyTo: z.string().regex(/^[a-f\d]{24}$/i).optional(),
});

const ymdDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const reportQuerySchema = z.object({
  from: ymdDate.optional(),
  to: ymdDate.optional(),
  team: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid team').optional(),
});

export const dashboardQuerySchema = z.object({
  scope: z.enum(['me', 'team', 'all']).optional(),
  team: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid team').optional(),
});
