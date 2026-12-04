import ApiError from '../../utils/ApiError.js';
import generateClientId from '../../utils/generateClientId.js';
import * as clientRepository from './client.repository.js';
import * as leadRepository from '../leads/lead.repository.js';
import * as notificationService from '../notifications/notification.service.js';
import User from '../auth/auth.model.js';
import { sendClientOnboardingEmail } from '../../services/emailService.js';
import logger from '../../utils/logger.js';
import { ROLES } from '../../constants/index.js';

// Only super admins delete clients, so only they see and restore deleted ones.
const isSuperAdmin = (user) => user?.role === ROLES.SUPER_ADMIN;

// A deleted client keeps its GST number so it can be restored; super admins get its id so the apps can offer Restore.
const assertGstFree = async (gstNumber, user) => {
  if (!gstNumber) return;
  const existing = await clientRepository.findByGst(gstNumber);
  if (!existing) return;
  if (existing.isDeleted) {
    const message = 'A deleted client has this GST number';
    throw new ApiError(409, message, [
      { field: 'gstNumber', message, ...(isSuperAdmin(user) && { deletedClientId: String(existing._id) }) },
    ]);
  }
  throw ApiError.conflict('A client with this GST number already exists');
};

export const create = async (data, user) => {
  await assertGstFree(data.gstNumber, user);

  const clientId = await generateClientId(data.brand);

  const payload = {
    clientId,
    brand: data.brand,
    companyName: data.companyName,
    contactPerson: data.contactPerson,
    email: data.email,
    phone: data.phone || null,
    gstNumber: data.gstNumber || null,
    panNumber: data.panNumber || null,
    address: data.address || {},
    status: data.status || 'active',
    createdBy: user._id,
  };

  if (data.notes) {
    payload.notes = [{ text: data.notes, createdBy: user._id }];
  }

  const client = await clientRepository.create(payload);

  sendClientOnboardingEmail(data.email, {
    clientName: data.contactPerson,
    companyName: data.companyName,
    clientId: client.clientId,
    brand: data.brand,
  }).catch((err) => logger.error(`[create-client] Welcome email failed: ${err.message}`));

  return client;
};

export const convertFromLead = async (leadId, user) => {
  const lead = await leadRepository.findById(leadId);
  if (!lead) {
    throw ApiError.notFound('Lead not found');
  }

  if (lead.convertedToClient) {
    throw ApiError.conflict('This lead has already been converted to a client');
  }

  const brand = lead.brand || 'panigrahna';
  const clientId = await generateClientId(brand);

  const client = await clientRepository.create({
    clientId,
    brand,
    companyName: lead.company || lead.name,
    contactPerson: lead.name,
    email: lead.email,
    phone: lead.phone,
    convertedFrom: lead._id,
    status: 'active',
    createdBy: user._id,
  });

  await leadRepository.updateById(leadId, {
    convertedToClient: client._id,
    convertedAt: new Date(),
  });

  // Only people who can open clients: staff, minus employees without a clients grant (never client accounts).
  const allMembers = await User.find({
    isActive: true,
    role: { $ne: 'client' },
    $or: [{ role: { $ne: 'employee' } }, { readOnlyModules: 'clients' }],
  }).select('_id');
  const memberIds = allMembers
    .map((u) => String(u._id))
    .filter((uid) => uid !== String(user._id));

  const notif = notificationService.buildNotification('lead_converted', {
    leadName: lead.name,
  });
  notificationService.createAndSendBulk(memberIds, {
    referenceId: client._id, referenceModel: 'Client',
    actionBy: user._id, link: `/clients/${client._id}`,
    ...notif,
  }).catch(() => {});

  sendClientOnboardingEmail(lead.email, {
    clientName: lead.name,
    companyName: lead.company || lead.name,
    clientId: client.clientId,
    brand,
  }).catch((err) => logger.error(`[convert-lead] Welcome email failed: ${err.message}`));

  return client;
};

export const getAll = async (query, options, user) => {
  if (query.deleted && !isSuperAdmin(user)) {
    throw ApiError.forbidden('Only super admins can see deleted clients');
  }
  return clientRepository.findAll(query, options);
};

export const getById = async (id, user) => {
  const client = await clientRepository.findById(id);
  // Super admins can open a deleted client to restore it; everyone else gets 404.
  if (!client || (client.isDeleted && !isSuperAdmin(user))) {
    throw ApiError.notFound('Client not found');
  }
  return client;
};

export const update = async (id, data, user) => {
  const client = await clientRepository.findById(id);
  if (!client || client.isDeleted) {
    throw ApiError.notFound('Client not found');
  }

  // The venture is fixed at creation: the client ID is coded from it. Only an old client without one may get one.
  if (data.brand && client.brand && data.brand !== client.brand) {
    throw ApiError.badRequest("A client's venture can't change after it's created.");
  }

  if (data.gstNumber && data.gstNumber !== client.gstNumber) {
    await assertGstFree(data.gstNumber, user);
  }

  return clientRepository.updateById(id, data);
};

// Soft delete: the client leaves lists and pickers, and everything linked to it keeps showing it.
export const remove = async (id, user) => {
  const client = await clientRepository.findById(id);
  if (!client || client.isDeleted) {
    throw ApiError.notFound('Client not found');
  }
  return clientRepository.softDeleteById(id, user._id);
};

export const restore = async (id) => {
  const client = await clientRepository.findById(id);
  if (!client?.isDeleted) {
    throw ApiError.notFound('Deleted client not found');
  }
  // While it was deleted, another client may have been given its GST number.
  const clash = client.gstNumber ? await clientRepository.findByGst(client.gstNumber) : null;
  if (clash && !clash.isDeleted && String(clash._id) !== String(client._id)) {
    throw ApiError.conflict(`${clash.companyName} now has this GST number. Change it there, then restore.`);
  }
  await clientRepository.restoreById(id);
  return clientRepository.findById(id);
};

export const getStats = async () => {
  const [statusCounts, brandCounts, total] = await Promise.all([
    clientRepository.countByStatus(),
    clientRepository.countByBrand(),
    clientRepository.countAll(),
  ]);

  const stats = { total, active: 0, inactive: 0 };
  statusCounts.forEach(({ _id, count }) => {
    stats[_id] = count;
  });

  // byBrand: active clients per venture, matching the lists' default filter (and what older app builds expect).
  // byBrandInactive: the super admins' Inactive view. Old records without a venture count in the totals only.
  const byBrand = {};
  const byBrandInactive = {};
  brandCounts.forEach(({ _id, count }) => {
    if (!_id.brand) return;
    if (_id.status === 'active') byBrand[_id.brand] = count;
    else if (_id.status === 'inactive') byBrandInactive[_id.brand] = count;
  });

  return { ...stats, byBrand, byBrandInactive };
};

export const getMyProfile = async (user, clientProfile) => {
  const client = clientProfile || (await clientRepository.findOneByUser(user._id));
  if (!client) {
    throw ApiError.forbidden('Client profile not found');
  }

  const [Project, Meeting] = await Promise.all([
    import('../projects/project.model.js').then((m) => m.default),
    import('../meetings/meeting.model.js').then((m) => m.default),
  ]);

  const [projectsByStatus, totalProjects, upcomingMeetings] = await Promise.all([
    Project.aggregate([
      { $match: { client: client._id } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Project.countDocuments({ client: client._id }),
    Meeting.countDocuments({
      $or: [{ client: client._id }, { attendees: user._id }],
      status: 'scheduled',
      date: { $gte: new Date() },
    }),
  ]);

  return {
    client: {
      _id: client._id,
      companyName: client.companyName,
      contactPerson: client.contactPerson,
      email: client.email,
      phone: client.phone,
      brand: client.brand,
      status: client.status,
      address: client.address,
    },
    stats: {
      projectsByStatus,
      totalProjects,
      upcomingMeetings,
    },
  };
};
