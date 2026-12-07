import { beforeEach, describe, expect, it, vi } from 'vitest';

const ADMIN = { _id: 'a1', role: 'admin', name: 'Asha' };
const OTHER = { _id: 'a2', role: 'admin', name: 'Ravi' };
const findById = vi.fn();
const updateUser = vi.fn(async (id, data) => ({ ...(id === 'a1' ? ADMIN : OTHER), ...data }));
vi.mock('../../auth/auth.repository.js', () => ({ findById, updateUser }));
vi.mock('../../employees/employee.service.js', () => ({
  hasCompensationPayload: () => false,
  assertCanManageCompensation: () => {},
  isEmployeeRole: () => false,
  getProfileMap: async () => new Map(),
  getCompensationMap: async () => new Map(),
  serializeUserEmployment: (u) => u,
}));

const { updateUser: update } = await import('../users.service.js');

beforeEach(() => {
  vi.clearAllMocks();
  findById.mockImplementation(async (id) => (id === 'a1' ? ADMIN : OTHER));
});

// M2: demoting or deactivating yourself locked you out mid-session.
describe('PATCH /users/:id on your own account', () => {
  it("refuses changing your own role", async () => {
    await expect(update('a1', { role: 'employee' }, ADMIN)).rejects.toThrow(/can't change your own role/);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('refuses deactivating yourself', async () => {
    await expect(update('a1', { isActive: false }, ADMIN)).rejects.toThrow(/can't deactivate your own account/);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('still saves your own details when the role is unchanged', async () => {
    await update('a1', { name: 'Asha P', role: 'admin', isActive: true }, ADMIN);
    expect(updateUser).toHaveBeenCalledWith('a1', expect.objectContaining({ name: 'Asha P' }));
  });

  it('lets an admin change another admin (the apps ask to confirm first)', async () => {
    await update('a2', { role: 'employee' }, ADMIN);
    expect(updateUser).toHaveBeenCalledWith('a2', expect.objectContaining({ role: 'employee' }));
  });
});
