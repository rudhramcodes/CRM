import mongoose from 'mongoose';
import ApiError from '../../utils/ApiError.js';
import { escapeRegex } from '../../utils/pagination.js';
import * as authRepository from '../auth/auth.repository.js';
import { issueVerificationOtp } from '../auth/auth.service.js';
import { ROLE_PERMISSIONS } from '../../constants/index.js';
import { sendWelcomeEmail } from '../../services/emailService.js';
import { isPayrollAdmin } from '../../utils/payrollAccess.js';
import * as employeeService from '../employees/employee.service.js';

// A person's own records go with their account; any other record that names them blocks the delete.
const OWN_RECORDS = {
  Notification: 'recipient',
  UserPreference: 'user',
  LeaveBalance: 'employee',
  EmployeeProfile: 'user',
  EmployeeCompensation: 'employee',
};

// Every path in a schema that holds a user id, including inside arrays and sub-documents.
// shortcut: ids kept in Mixed fields (e.g. quotation send attempts) aren't seen; give such fields a typed ref to count them.
export const userRefPaths = (schema, prefix = '') => {
  const paths = [];
  schema.eachPath((path, type) => {
    if ((type.options?.ref ?? type.caster?.options?.ref) === 'User') paths.push(prefix + path);
    if (type.schema) paths.push(...userRefPaths(type.schema, `${prefix}${path}.`));
  });
  return paths;
};

// The kinds of record that still point at this user, in words: ['task', 'salary slip'].
const linkedRecordTypes = async (userId) => {
  const linked = await Promise.all(mongoose.modelNames().map(async (name) => {
    const model = mongoose.model(name);
    const paths = userRefPaths(model.schema).filter((path) => path !== OWN_RECORDS[name]);
    if (!paths.length) return null;
    return (await model.exists({ $or: paths.map((path) => ({ [path]: userId })) })) ? name : null;
  }));
  return linked.filter(Boolean).map((name) => name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
};

const EMPLOYMENT_FIELDS = ['designation', 'dateOfJoining', 'dateOfLeaving'];

const splitEmploymentData = (data = {}) => {
  const userData = { ...data };
  const employmentData = {};
  for (const field of EMPLOYMENT_FIELDS) {
    if (userData[field] !== undefined) {
      employmentData[field] = userData[field];
      delete userData[field];
    }
  }
  const compensationData = {};
  for (const field of ['monthlyGrossSalary', 'salaryEffectiveFrom', 'bankName', 'bankAccountNumber', 'ifscCode']) {
    if (userData[field] !== undefined) {
      compensationData[field] = userData[field];
      delete userData[field];
    }
  }
  return { userData, employmentData, compensationData };
};

const withEmployment = async (result, requester) => {
  const users = result.users || [];
  const userIds = users.map((user) => user._id);
  const [profileMap, compensationMap] = await Promise.all([
    employeeService.getProfileMap(userIds),
    isPayrollAdmin(requester) ? employeeService.getCompensationMap(userIds) : Promise.resolve(null),
  ]);
  const serialized = users.map((user) => employeeService.serializeUserEmployment(user, profileMap, compensationMap));
  return { ...result, users: serialized };
};

export const listUsers = async (query, options, requester) => {
  const filter = {};

  if (query.search) {
    const searchRegex = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [{ name: searchRegex }, { email: searchRegex }];
  }

  if (query.role) {
    filter.role = query.role;
  }

  // Location teams are staff only; null also matches older accounts without the field.
  if (query.officeLocation) {
    filter.officeLocation = query.officeLocation === 'none' ? null : query.officeLocation;
    if (!query.role) filter.role = { $ne: 'client' };
  }

  if (query.isActive !== undefined) {
    filter.isActive = query.isActive;
  }

  const result = await authRepository.findAllUsers(filter, options);
  return withEmployment(result, requester);
};

export const getUserById = async (id, requester) => {
  const user = await authRepository.findById(id);
  if (!user) {
    throw ApiError.notFound('User not found');
  }
  const result = await withEmployment({ users: [user] }, requester);
  return result.users[0];
};

export const createUser = async (userData, createdBy) => {
  if (userData.role === 'super_admin') {
    throw ApiError.forbidden('The existing Super Admin is the only Super Admin account.');
  }

  const existingUser = await authRepository.findByEmail(userData.email);
  if (existingUser) {
    throw ApiError.conflict('Email already registered');
  }

  const { userData: baseUserData, employmentData, compensationData } = splitEmploymentData(userData);
  const hasCompensation = employeeService.hasCompensationPayload(compensationData);
  if (hasCompensation) employeeService.assertCanManageCompensation(createdBy);

  const role = baseUserData.role || 'employee';
  const permissions = ROLE_PERMISSIONS[role] || [];

  const user = await authRepository.createUser({
    ...baseUserData,
    role,
    permissions,
    createdBy: createdBy?._id,
  });

  try {
    const profile = await employeeService.createProfileForUser(user, employmentData);
    if (hasCompensation) {
      if (!profile) throw ApiError.badRequest('Compensation can only be assigned to staff accounts');
      await employeeService.upsertCompensationForUser(user._id, compensationData, createdBy);
    }
  } catch (error) {
    await employeeService.deleteEmploymentForUser(user._id);
    await authRepository.deleteUserById(user._id);
    throw error;
  }

  sendWelcomeEmail(baseUserData.email, baseUserData.name);
  issueVerificationOtp(user).catch(() => {});

  const result = await withEmployment({ users: [user] }, createdBy);
  return result.users[0];
};

export const updateUser = async (id, updateData, updatedBy) => {
  const user = await authRepository.findById(id);
  if (!user) {
    throw ApiError.notFound('User not found');
  }

  // Only the Super Admin edits the Super Admin: an admin changing its email could take the account over
  // through "Forgot password".
  if (user.role === 'super_admin' && String(updatedBy?._id) !== String(user._id)) {
    throw ApiError.forbidden('Only the Super Admin can edit the Super Admin account.');
  }
  if (updateData.role === 'super_admin' && user.role !== 'super_admin') {
    throw ApiError.forbidden('The existing Super Admin is the only Super Admin account.');
  }
  if (user.role === 'super_admin' && updateData.role && updateData.role !== 'super_admin') {
    throw ApiError.forbidden('The existing Super Admin role cannot be changed.');
  }
  // Demoting or switching off your own account locks you out mid-session; another admin has to do it.
  if (String(updatedBy?._id) === String(user._id)) {
    if (updateData.role && updateData.role !== user.role) {
      throw ApiError.forbidden("You can't change your own role. Ask another admin.");
    }
    if (updateData.isActive === false) throw ApiError.forbidden("You can't deactivate your own account.");
  }

  const { userData, employmentData, compensationData } = splitEmploymentData(updateData);
  const hasCompensation = employeeService.hasCompensationPayload(compensationData);
  if (hasCompensation) employeeService.assertCanManageCompensation(updatedBy);

  const targetRole = userData.role || user.role;
  if (!employeeService.isEmployeeRole(targetRole) && (Object.keys(employmentData).length || hasCompensation)) {
    throw ApiError.badRequest('Employment and compensation fields only apply to staff accounts');
  }

  if (userData.role && userData.role !== user.role) {
    userData.permissions = ROLE_PERMISSIONS[userData.role] || [];
  }
  userData.updatedBy = updatedBy?._id;

  const updated = await authRepository.updateUser(id, userData);

  if (employeeService.isEmployeeRole(updated.role)) {
    const profile = await employeeService.ensureProfileForUser(updated);
    if (Object.keys(employmentData).length) {
      await employeeService.updateProfileForUser(updated._id, employmentData);
    }
    if (hasCompensation) {
      if (!profile) throw ApiError.badRequest('Compensation can only be assigned to staff accounts');
      await employeeService.upsertCompensationForUser(updated._id, compensationData, updatedBy);
    }
  }

  const result = await withEmployment({ users: [updated] }, updatedBy);
  return result.users[0];
};

export const deleteUser = async (id) => {
  const user = await authRepository.findById(id);
  if (!user) {
    throw ApiError.notFound('User not found');
  }

  if (user.role === 'super_admin') {
    throw ApiError.badRequest('Cannot delete super admin');
  }

  // Deleting someone with history would leave tasks, leads, teams and attendance pointing at nobody.
  const linked = await linkedRecordTypes(user._id);
  if (linked.length) {
    throw ApiError.conflict(
      `${user.name} still has records in: ${linked.join(', ')}. Deactivate the account instead of deleting it.`,
    );
  }

  await Promise.all(Object.entries(OWN_RECORDS).map(
    ([name, field]) => mongoose.models[name]?.deleteMany({ [field]: user._id }),
  ));
  await authRepository.deleteUserById(id);
};

export const updateUserRole = async (id, role) => {
  const user = await authRepository.findById(id);
  if (!user) {
    throw ApiError.notFound('User not found');
  }

  if (user.role === 'super_admin') {
    throw ApiError.badRequest('Cannot change super admin role');
  }

  const permissions = ROLE_PERMISSIONS[role] || [];
  const updated = await authRepository.updateUser(id, { role, permissions });
  if (updated && employeeService.isEmployeeRole(updated.role)) {
    await employeeService.ensureProfileForUser(updated);
  }
  return updated;
};

export const getUserStats = async () => {
  const { ROLES } = await import('../../constants/index.js');
  const stats = {};

  for (const role of Object.values(ROLES)) {
    stats[role] = await authRepository.countByRole(role);
  }

  stats.total = Object.values(stats).reduce((a, b) => a + b, 0);

  return stats;
};

export const getPortalStaff = async () => {
  const { ROLES } = await import('../../constants/index.js');
  const { default: User } = await import('../auth/auth.model.js');
  const users = await User.find({
    role: { $in: [ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.TEAM_LEAD, ROLES.HR, ROLES.EMPLOYEE] },
    isActive: true,
  })
    .select('_id name email avatar role')
    .sort({ name: 1 })
    .lean();
  return users;
};
