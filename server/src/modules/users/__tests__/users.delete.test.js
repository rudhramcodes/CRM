import { afterEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';

const ASHA = { _id: new mongoose.Types.ObjectId(), name: 'Asha', role: 'employee' };
const findById = vi.fn(async () => ASHA);
const deleteUserById = vi.fn(async () => ASHA);
vi.mock('../../auth/auth.repository.js', () => ({ findById, deleteUserById }));
vi.mock('../../employees/employee.service.js', () => ({}));

const { deleteUser, userRefPaths } = await import('../users.service.js');

const { ObjectId } = mongoose.Schema.Types;
const user = { type: ObjectId, ref: 'User' };
mongoose.model('TestTask', new mongoose.Schema({
  assignedTo: user,
  helpers: [user],
  comments: [new mongoose.Schema({ createdBy: user, text: String })],
  review: { by: user },
  project: { type: ObjectId, ref: 'Project' },
}));
if (!mongoose.models.Notification) mongoose.model('Notification', new mongoose.Schema({ recipient: user, actionBy: user }));

// No database here: answer exists/deleteMany per model.
let linkedModel = null;
const exists = vi.spyOn(mongoose.Model, 'exists').mockImplementation(async function () {
  return this.modelName === linkedModel ? { _id: 'x' } : null;
});
const deleteMany = vi.spyOn(mongoose.Model, 'deleteMany').mockImplementation(async () => ({ deletedCount: 0 }));

afterEach(() => {
  linkedModel = null;
  vi.clearAllMocks();
});

describe('userRefPaths', () => {
  it('finds user ids in fields, arrays, sub-documents and nested objects', () => {
    expect(userRefPaths(mongoose.model('TestTask').schema).sort())
      .toEqual(['assignedTo', 'comments.createdBy', 'helpers', 'review.by']);
  });
});

describe('DELETE /users/:id', () => {
  it('refuses while any record still points at the person, and deletes nothing', async () => {
    linkedModel = 'TestTask';
    await expect(deleteUser(String(ASHA._id))).rejects.toThrow(/Asha still has records in: test task\. Deactivate/);
    expect(deleteMany).not.toHaveBeenCalled();
    expect(deleteUserById).not.toHaveBeenCalled();
  });

  it('ignores their own notifications when checking, then deletes them with the account', async () => {
    await deleteUser(String(ASHA._id));
    const notificationCheck = exists.mock.calls.find((_, i) => exists.mock.contexts[i].modelName === 'Notification');
    expect(notificationCheck[0]).toEqual({ $or: [{ actionBy: ASHA._id }] });
    expect(deleteMany).toHaveBeenCalledWith({ recipient: ASHA._id });
    expect(deleteUserById).toHaveBeenCalledWith(String(ASHA._id));
  });

  it('never deletes the Super Admin', async () => {
    findById.mockResolvedValueOnce({ ...ASHA, role: 'super_admin' });
    await expect(deleteUser('sa')).rejects.toThrow(/Cannot delete super admin/);
    expect(deleteUserById).not.toHaveBeenCalled();
  });
});
