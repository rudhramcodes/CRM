import ApiError from '../../utils/ApiError.js';
import logger from '../../utils/logger.js';
import * as leadRepository from './lead.repository.js';
import * as clientRepository from '../clients/client.repository.js';
import Client from '../clients/client.model.js';
import Invoice from '../invoices/invoice.model.js';
import Meeting from '../meetings/meeting.model.js';
import Payment from '../payments/payment.model.js';
import Project from '../projects/project.model.js';
import Quotation from '../quotations/quotation.model.js';
import * as notificationService from '../notifications/notification.service.js';
import generateClientId, { releaseClientId } from '../../utils/generateClientId.js';
import * as XLSX from 'xlsx';
import { LEAD_STATUS, LEAD_BRANDS, ROLES } from '../../constants/index.js';
import { sendClientOnboardingEmail, sendNewLeadEmail } from '../../services/emailService.js';


const LEAD_SOURCES = ['google_ads', 'referral', 'instagram', 'linkedin', 'website', 'email', 'call', 'other'];
const MAX_IMPORT_ROWS = 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+]?[\d\s()-]{7,15}$/;

const HEADER_ALIASES = {
  name: ['name', 'leadname', 'fullname', 'lead_name', 'full_name'],
  email: ['email', 'emailaddress', 'email_address'],
  phone: ['phone', 'phonenumber', 'phone_number', 'mobile', 'contactnumber', 'contact_number'],
  company: ['company', 'companyname', 'company_name', 'organization', 'organisation'],
  brand: ['brand', 'venture'],
  source: ['source', 'leadsource', 'lead_source'],
  status: ['status', 'leadstatus', 'lead_status'],
  notes: ['notes', 'note', 'comments', 'comment'],
  followUpDate: ['followupdate', 'follow_up_date', 'followup', 'follow_up'],
};

const normalizeHeader = (header) =>
  String(header || '').trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/_+/g, '_');

const buildHeaderMap = (rawRow) => {
  const aliasToField = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    for (const alias of aliases) aliasToField[normalizeHeader(alias)] = field;
  }
  const map = {};
  for (const rawHeader of Object.keys(rawRow)) {
    const field = aliasToField[normalizeHeader(rawHeader)];
    if (field) map[field] = rawRow[rawHeader];
  }
  return map;
};

const normalizeEnum = (value, allowed) => {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;
  const normalized = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (allowed.includes(normalized)) return normalized;
  return null;
};

const isValidPhone = (value) => {
  if (!value) return true;
  if (!PHONE_RE.test(value)) return false;
  const raw = String(value);
  const national = raw.startsWith('+') ? raw.replace(/^\+?\d{1,3}\s*/, '') : raw;
  const digits = national.replace(/[^\d]/g, '');
  return digits.length >= 10;
};

const parseDate = (value) => {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
};

// Staff create and edit only: a repeat website inquiry must never be lost to this check.
// Unique within a venture: the same person may be a lead of several ventures.
export const assertPhoneFree = async (phone, brand, excludeId) => {
  const other = await leadRepository.findByPhone(phone, brand, excludeId);
  if (other) {
    const message = `A lead with this phone number already exists in this venture (${other.name})`;
    throw new ApiError(409, message, [{ field: 'phone', message }]);
  }
};

// Only admins may see and restore deleted leads.
const isAdmin = (user) => [ROLES.SUPER_ADMIN, ROLES.ADMIN].includes(user?.role);

export const createLead = async (data, user) => {
  const brand = data.brand || 'panigrahna';
  const existing = await leadRepository.findByEmail(data.email, brand);
  if (existing?.isDeleted) {
    // A deleted lead still holds its email (unique index); admins get its id so the apps can offer Restore.
    const message = 'A deleted lead has this email';
    throw new ApiError(409, message, [
      { field: 'email', message, ...(isAdmin(user) && { deletedLeadId: String(existing._id) }) },
    ]);
  }
  if (existing) {
    throw ApiError.conflict('A lead with this email already exists in this venture');
  }

  // Reuse this venture's client with this email, or create a new inactive one
  let client = await clientRepository.findByEmail(data.email, brand);
  let clientId = client?.clientId || null;
  let madeClient = false; // this call created the client, so a failed lead save must undo it

  if (!client) {
    try {
      clientId = await generateClientId(brand);
      client = await clientRepository.create({
        clientId,
        brand,
        companyName: data.company || data.name,
        contactPerson: data.name,
        email: data.email,
        phone: data.phone || null,
        status: 'inactive',
        createdBy: user._id,
      });
      madeClient = true;
    } catch (err) {
      if (err.code === 11000) {
        client = await clientRepository.findByEmail(data.email, brand);
        if (client) {
          clientId = client.clientId;
        } else {
          clientId = await generateClientId(brand);
          client = await clientRepository.create({
            clientId,
            brand,
            companyName: data.company || data.name,
            contactPerson: data.name,
            email: data.email,
            phone: data.phone || null,
            status: 'inactive',
            createdBy: user._id,
          });
          madeClient = true;
        }
      } else {
        logger.error(`[lead-create] Failed to create initial inactive client: ${err.message}`);
        await releaseClientId(clientId).catch(() => {});
        throw err;
      }
    }
  }

  const leadData = {
    ...data,
    brand,
    clientId,
    convertedToClient: client?._id || null,
    createdBy: user._id,
    assignedTo: data.assignedTo || user._id,
  };

  if (data.notes?.length) {
    leadData.notes = data.notes.map((n) => ({
      text: n.text,
      createdBy: user._id,
    }));
  }

  if (data.followUpDate) {
    leadData.followUpDate = new Date(data.followUpDate);
  }

  const lead = await leadRepository.create(leadData).catch(async (err) => {
    if (madeClient) {
      await clientRepository.hardDeleteById(client._id)
        .then(() => releaseClientId(clientId))
        .catch((e) => logger.warn(`[lead-create] Undoing the new client failed: ${e.message}`));
    }
    throw err;
  });

  // Link client back to lead if not already set
  if (client && !client.convertedFrom) {
    client.convertedFrom = lead._id;
    await client.save().catch((err) => logger.warn(`[lead-create] Linking client.convertedFrom failed: ${err.message}`));
  }

  const { default: User } = await import('../auth/auth.model.js');
  // Only people who can open leads: staff, minus employees without a leads grant (never client accounts).
  const allUsers = await User.find({
    isActive: true,
    role: { $ne: 'client' },
    $or: [{ role: { $ne: 'employee' } }, { readOnlyModules: 'leads' }],
  }).select('_id email role');
  const recipientIds = allUsers
    .map((u) => String(u._id))
    .filter((uid) => uid !== String(user._id) || data.source === 'website');

  // Send email to super_admin, admin, manager
  const emailRecipients = allUsers
    .filter((u) => ['super_admin', 'admin', 'team_lead'].includes(u.role) && u.email)
    .map((u) => u.email);

  if (emailRecipients.length > 0) {
    sendNewLeadEmail(emailRecipients, {
      leadName: lead.name,
      email: lead.email,
      phone: lead.phone,
      company: lead.company,
      brand: lead.brand,
      source: lead.source,
      notes: lead.notes?.[0]?.text || '',
      leadId: lead._id,
    }).catch((err) => logger.error(`[lead-create] Email failed: ${err.message}`));
  }

  const notif = notificationService.buildNotification('lead_created', {
    leadName: lead.name, source: lead.source || 'manual',
  });
  notificationService.createAndSendBulk(recipientIds, {
    referenceId: lead._id, referenceModel: 'Lead',
    actionBy: user._id, link: `/leads/${lead._id}`, ...notif,
  }).catch(() => {});

  if (data.assignedTo && String(data.assignedTo) !== String(user._id)) {
    const assignedNotif = notificationService.buildNotification('lead_assigned', {
      leadName: lead.name, actorName: user.name,
    });
    notificationService.createAndSend({
      recipient: data.assignedTo, referenceId: lead._id, referenceModel: 'Lead',
      actionBy: user._id, link: `/leads/${lead._id}`,
      ...assignedNotif,
    }).catch(() => {});
  }

  return lead;
};

export const getLeads = async (query) => {
  const { page, limit, search, status, source, assignedTo, brand, sortBy, sortOrder } = query;

  return leadRepository.findAll(
    { search, status, source, assignedTo, brand },
    { page, limit, sortBy, sortOrder: sortOrder === 'asc' ? 'asc' : 'desc' },
  );
};

export const getLeadById = async (id, user) => {
  // Admins can open a deleted lead (isDeleted: true) to restore it; everyone else gets 404.
  const lead = (await leadRepository.findById(id))
    || (isAdmin(user) ? await leadRepository.findById(id, true) : null);
  if (!lead) {
    throw ApiError.notFound('Lead not found');
  }
  
  if (!lead.isRead) {
    lead.isRead = true;
    await lead.save();
  }
  
  return lead;
};

export const updateLead = async (id, data, user) => {
  const lead = await leadRepository.findById(id);
  if (!lead) {
    throw ApiError.notFound('Lead not found');
  }

  // Only an old lead without a venture may get one (checked below), so this is the venture it ends up in.
  const brand = lead.brand || data.brand || 'panigrahna';

  if (data.email && data.email !== lead.email) {
    const existing = await leadRepository.findByEmail(data.email, brand);
    if (existing && existing._id.toString() !== id) {
      throw ApiError.conflict('A lead with this email already exists in this venture');
    }
  }

  // The venture is fixed at creation: the client ID is coded from it. Only an old lead without one may get one.
  if (data.brand && lead.brand && data.brand !== lead.brand) {
    throw ApiError.badRequest("A lead's venture can't change after it's created.");
  }

  // Checked only when the number changes, so leads that already share a phone stay editable.
  if (data.phone && leadRepository.phoneKey(data.phone) !== leadRepository.phoneKey(lead.phone)) {
    await assertPhoneFree(data.phone, brand, id);
  }

  // Edit forms resend the current stage, so only a real move to won converts and announces it.
  const converting = data.status === 'won' && lead.status !== 'won';

  if (data.status && data.status !== lead.status) {
    // Won is final: the client is active and the welcome email has gone out, neither can be undone.
    if (lead.status === 'won') {
      throw ApiError.badRequest("A won lead can't change stage. It has already been converted to a client.");
    }
    if (data.status === 'lost' && lead.status === 'new') {
      throw ApiError.badRequest('Cannot mark lead as lost without contacting them first. Please contact the lead before marking as lost.');
    }

    // If status is changed to 'won', auto-activate client
    if (data.status === 'won') {
      let client = null;
      if (lead.convertedToClient) {
        client = await clientRepository.findById(lead.convertedToClient);
      }
      if (!client) {
        client = await clientRepository.findByEmail(data.email || lead.email, brand);
      }

      const clientEmail = data.email || lead.email;

      if (client) {
        client.status = 'active';
        // Winning the lead brings back a client a super admin had deleted, with the same ID and history.
        if (client.isDeleted) Object.assign(client, { isDeleted: false, deletedAt: null, deletedBy: null });
        if (!client.convertedFrom) client.convertedFrom = lead._id;
        await client.save();
        data.convertedToClient = client._id;
        data.clientId = client.clientId;
      } else {
        try {
          const clientId = lead.clientId || (await generateClientId(brand));
          client = await clientRepository.create({
            clientId,
            companyName: lead.company || lead.name,
            contactPerson: lead.name,
            email: clientEmail,
            phone: lead.phone,
            brand,
            convertedFrom: lead._id,
            status: 'active',
            createdBy: user._id,
          });
          data.convertedToClient = client._id;
          data.clientId = client.clientId;
        } catch (err) {
          if (err.code === 11000) {
            client = await clientRepository.findByEmail(clientEmail, brand);
            if (client) {
              client.status = 'active';
              await client.save();
              data.convertedToClient = client._id;
              data.clientId = client.clientId;
            }
          }
        }
      }

      if (client) {
        sendClientOnboardingEmail(clientEmail, {
          clientName: lead.name,
          companyName: lead.company || lead.name,
          clientId: client.clientId,
          brand,
        }).catch((err) => logger.error(`[lead-convert] Welcome email failed: ${err.message}`));
      }

      data.convertedAt = new Date();
    }

    // A lead leaving "lost" drops its old reason, so a later loss starts from a blank one.
    if (lead.status === 'lost') data.lostReason = null;
    data.statusChangedAt = new Date();
    data.statusChangedBy = user._id;
  }

  // If lead basic info changed and client is still inactive, sync to inactive client
  if (lead.convertedToClient) {
    const linkedClient = await clientRepository.findById(lead.convertedToClient);
    if (linkedClient && linkedClient.status === 'inactive') {
      let clientChanged = false;
      if (data.name && data.name !== linkedClient.contactPerson) {
        linkedClient.contactPerson = data.name;
        clientChanged = true;
      }
      if (data.company !== undefined && data.company !== linkedClient.companyName) {
        linkedClient.companyName = data.company || data.name || lead.name;
        clientChanged = true;
      }
      if (data.phone !== undefined && data.phone !== linkedClient.phone) {
        linkedClient.phone = data.phone;
        clientChanged = true;
      }
      if (data.email && data.email !== linkedClient.email) {
        linkedClient.email = data.email;
        clientChanged = true;
      }
      // A client's venture is fixed once set (its client ID is coded from it); only a client without one takes the lead's.
      if (data.brand && !linkedClient.brand) {
        linkedClient.brand = data.brand;
        clientChanged = true;
      }
      if (clientChanged) {
        await linkedClient.save().catch((err) => logger.warn(`[updateLead] Syncing inactive client failed: ${err.message}`));
      }
    }
  }

  if (data.assignedTo) {
    const currentAssigned = lead.assignedTo
      ? String(lead.assignedTo._id || lead.assignedTo)
      : null;
    const newAssigned = String(data.assignedTo);

    if (newAssigned !== currentAssigned && newAssigned !== String(user._id)) {
      const notif = notificationService.buildNotification('lead_assigned', {
        leadName: lead.name, actorName: user.name,
      });
      notificationService.createAndSend({
        recipient: data.assignedTo, referenceId: lead._id, referenceModel: 'Lead',
        actionBy: user._id, link: `/leads/${lead._id}`,
        ...notif,
      }).catch(() => {});
    }

    if (currentAssigned && currentAssigned !== newAssigned && currentAssigned !== String(user._id)) {
      const notif = notificationService.buildNotification('lead_assigned', {
        leadName: lead.name, actorName: user.name,
      });
      notificationService.createAndSend({
        recipient: currentAssigned, referenceId: lead._id, referenceModel: 'Lead',
        actionBy: user._id, link: `/leads/${lead._id}`,
        title: `${user.name} reassigned a lead`,
        message: `${user.name} reassigned "${lead.name}" to another team member`,
        ...notif,
      }).catch(() => {});
    }
  }

  if (data.followUpDate) {
    data.followUpDate = new Date(data.followUpDate);  
  }

  const updated = await leadRepository.updateById(id, data);

  if (converting) {
    const { default: User } = await import('../auth/auth.model.js');
    // The alert opens the client, so only people who can open clients get it: staff, minus employees without a clients grant.
    const allMembers = await User.find({
      isActive: true,
      role: { $ne: 'client' },
      $or: [{ role: { $ne: 'employee' } }, { readOnlyModules: 'clients' }],
    }).select('_id');
    const memberIds = allMembers
      .map((u) => String(u._id))
      .filter((uid) => uid !== String(user._id));

    const clientId = data.convertedToClient || updated.convertedToClient;
    const notif = notificationService.buildNotification('lead_converted', {
      leadName: lead.name,
    });
    notificationService.createAndSendBulk(memberIds, {
      referenceId: clientId || updated._id, referenceModel: 'Client',
      actionBy: user._id, link: clientId ? `/clients/${clientId}` : `/leads/${updated._id}`,
      ...notif,
    }).catch(() => {});
  }

  return updated;
};

export const addNote = async (id, noteData, user) => {
  const lead = await leadRepository.findById(id);
  if (!lead) {
    throw ApiError.notFound('Lead not found');
  }

  lead.notes.push({
    text: noteData.text,
    createdBy: user._id,
  });

  await lead.save();
  return lead;
};

export const deleteLead = async (id) => {
  const lead = await leadRepository.findById(id);
  if (!lead) {
    throw ApiError.notFound('Lead not found');
  }

  // A won lead is a client's history: it stays (same rule as its stage, which is final).
  if (lead.status === 'won') {
    throw ApiError.badRequest("A won lead can't be deleted. It has already been converted to a client.");
  }

  await leadRepository.deleteById(id);
  await removeUnusedClient(lead);
};

// Anything that makes a client worth keeping once its lead is gone.
const CLIENT_USERS = [Invoice, Meeting, Payment, Project, Quotation];

// Every new lead gets an inactive client at once. When the lead is deleted, that client goes too,
// unless it was activated, came from elsewhere, or is used by any record. The lead stays deleted either way.
export const removeUnusedClient = async (lead) => {
  try {
    const clientRef = lead.convertedToClient?._id || lead.convertedToClient;
    if (!clientRef) return;
    const client = await clientRepository.findById(clientRef);
    if (!client || client.status !== 'inactive' || String(client.convertedFrom || '') !== String(lead._id)) return;
    const used = await Promise.all(CLIENT_USERS.map((Model) => Model.exists({ client: client._id })));
    if (used.some(Boolean)) return;
    await clientRepository.hardDeleteById(client._id); // nothing links to it, so erase rather than soft-delete
    await releaseClientId(client.clientId);
  } catch (err) {
    logger.warn(`[lead-delete] Removing unused client failed: ${err.message}`);
  }
};

export const restoreLead = async (id, user) => {
  const lead = await leadRepository.findById(id, true);
  if (!lead) {
    throw ApiError.notFound('Deleted lead not found');
  }
  // Deleted leads don't count for the duplicate-phone check, so another lead may have taken the number since.
  const brand = lead.brand || 'panigrahna';
  await assertPhoneFree(lead.phone, brand, lead._id);
  // Its unused client was removed on delete: give it one again, keeping the old client ID when it's still free.
  if (!lead.convertedToClient) {
    let client = await clientRepository.findByEmail(lead.email, brand);
    if (!client) {
      const base = {
        brand,
        companyName: lead.company || lead.name,
        contactPerson: lead.name,
        email: lead.email,
        phone: lead.phone || null,
        status: 'inactive',
        convertedFrom: lead._id,
        createdBy: user._id,
      };
      client = await clientRepository.create({ ...base, clientId: lead.clientId || (await generateClientId(brand)) })
        .catch(async (err) => {
          if (err.code !== 11000) throw err;
          return clientRepository.create({ ...base, clientId: await generateClientId(brand) });
        });
    }
    lead.convertedToClient = client._id;
    lead.clientId = client.clientId;
  }
  lead.isDeleted = false;
  await lead.save();
  return lead;
};

export const bulkDelete = async (ids) => {
  const wonCount = await leadRepository.countAll({ _id: { $in: ids }, isDeleted: false, status: 'won' });
  if (wonCount > 0) {
    throw ApiError.badRequest(`${wonCount} selected lead(s) are already won and can't be deleted. Deselect them and try again.`);
  }
  const leads = await leadRepository.findLiveByIds(ids);
  const result = await leadRepository.deleteMany(ids);
  await Promise.all(leads.map(removeUnusedClient));
  return result;
};

export const bulkUpdateStatus = async (ids, data, user) => {
  const wonCount = await leadRepository.countAll({ _id: { $in: ids }, isDeleted: false, status: 'won' });
  if (wonCount > 0) {
    throw ApiError.badRequest(`${wonCount} selected lead(s) are already won and can't change stage. Deselect them and try again.`);
  }
  if (data.status === 'lost') {
    const uncontactedCount = await leadRepository.countAll({
      _id: { $in: ids },
      isDeleted: false,
      status: 'new',
    });
    if (uncontactedCount > 0) {
      throw ApiError.badRequest(`Cannot mark ${uncontactedCount} lead(s) as lost without contacting them first. Please contact new leads before marking as lost.`);
    }
  }

  return leadRepository.updateMany(ids, {
    status: data.status,
    lostReason: null, // bulk never sets "lost", so any old reason is stale
    statusChangedAt: new Date(),
    statusChangedBy: user._id,
  });
};

export const importLeads = async (file, user) => {
  let workbook;
  try {
    workbook = XLSX.read(file.buffer, { type: 'buffer' });
  } catch {
    throw ApiError.badRequest('Could not read the file. Please upload a valid .xlsx, .xls or .csv file.');
  }

  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw ApiError.badRequest('The file has no data sheet.');

  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  if (rawRows.length === 0) throw ApiError.badRequest('The file has no data rows.');
  if (rawRows.length > MAX_IMPORT_ROWS) {
    throw ApiError.badRequest(`Too many rows (${rawRows.length}). Maximum is ${MAX_IMPORT_ROWS} leads per file.`);
  }

  const fileEmails = rawRows
    .map((r) => buildHeaderMap(r).email)
    .filter(Boolean)
    .map((e) => String(e).trim().toLowerCase());
  const existing = await leadRepository.findEmails(fileEmails);
  // Email is unique per venture, so duplicates are keyed by email + venture.
  const emailKey = (email, brand) => `${email}|${brand || 'panigrahna'}`;
  const existingEmails = new Set(existing.map((l) => emailKey(l.email.toLowerCase(), l.brand)));

  const errors = [];
  const validLeads = [];
  const seenEmails = new Set();

  rawRows.forEach((rawRow, index) => {
    const row = buildHeaderMap(rawRow);
    const rowNumber = index + 2;
    const skip = (reason) => errors.push({ row: rowNumber, reason });

    if (Object.values(row).every((v) => String(v ?? '').trim() === '')) return;

    const name = String(row.name ?? '').trim();
    if (!name) return skip('Name is required');

    const email = String(row.email ?? '').trim().toLowerCase();
    if (!email) return skip('Email is required');
    if (!EMAIL_RE.test(email)) return skip('Invalid email address');

    const brand = normalizeEnum(row.brand, LEAD_BRANDS);
    if (brand === null) return skip(`Invalid brand. Allowed: ${LEAD_BRANDS.join(', ')}`);

    const key = emailKey(email, brand);
    if (seenEmails.has(key)) return skip('Duplicate email for this venture within the file');
    if (existingEmails.has(key)) return skip('Email already exists in this venture');
    seenEmails.add(key);

    const phone = String(row.phone ?? '').trim();
    if (phone && !isValidPhone(phone)) return skip('Invalid phone number');

    const source = normalizeEnum(row.source, LEAD_SOURCES);
    if (source === null) return skip(`Invalid source. Allowed: ${LEAD_SOURCES.join(', ')}`);

    const status = normalizeEnum(row.status, Object.values(LEAD_STATUS));
    if (status === null) return skip('Invalid status');

    const followUpDate = parseDate(row.followUpDate);
    if (followUpDate === null) return skip('Invalid follow up date. Use YYYY-MM-DD');

    const notes = String(row.notes ?? '').trim();
    if (notes.length > 2000) return skip('Notes must not exceed 2000 characters');

    validLeads.push({
      name,
      email,
      phone: phone || null,
      company: String(row.company ?? '').trim() || null,
      brand: brand || 'panigrahna', // as createLead does, so the email + venture index sees the real venture
      source: source || 'other',
      status: status || LEAD_STATUS.NEW,
      notes: notes ? [{ text: notes, createdBy: user._id }] : [],
      followUpDate: followUpDate || null,
      assignedTo: null,
      createdBy: user._id,
    });
  });

  let imported = 0;
  if (validLeads.length > 0) {
    for (const leadItem of validLeads) {
      const b = leadItem.brand;
      let client = await clientRepository.findByEmail(leadItem.email, b);
      let clientId;
      if (client) {
        clientId = client.clientId;
      } else {
        try {
          clientId = await generateClientId(b);
          client = await clientRepository.create({
            clientId,
            brand: b,
            companyName: leadItem.company || leadItem.name,
            contactPerson: leadItem.name,
            email: leadItem.email,
            phone: leadItem.phone || null,
            status: 'inactive',
            createdBy: user._id,
          });
        } catch (err) {
          if (err.code === 11000) {
            client = await clientRepository.findByEmail(leadItem.email, b);
            clientId = client?.clientId || null;
          }
        }
      }
      leadItem.clientId = clientId;
      leadItem.convertedToClient = client?._id || null;
    }

    const result = await leadRepository.insertMany(validLeads);
    imported = result.length;

    // Link back client.convertedFrom to lead
    for (const leadDoc of result) {
      if (leadDoc.convertedToClient) {
        await Client.findByIdAndUpdate(leadDoc.convertedToClient, { convertedFrom: leadDoc._id }).catch(() => {});
      }
    }
  }

  return { imported, skipped: errors.length, errors };
};

// Optional { search, status, brand, source }: the same filters as the list, so the counts match it.
export const getLeadStats = async ({ search, status, brand, source } = {}) => {
  const filters = { search, status, brand, source };
  const [statusCounts, brandCounts] = await Promise.all([
    leadRepository.countByStatus(filters),
    leadRepository.countByBrand(filters),
  ]);

  const stats = {
    total: 0,
    new: 0,
    contacted: 0,
    meeting_scheduled: 0,
    proposal_sent: 0,
    won: 0,
    lost: 0,
  };

  for (const item of statusCounts) {
    stats[item._id] = item.count;
    stats.total += item.count;
  }

  const byBrand = {};
  for (const item of brandCounts) {
    byBrand[item._id || 'unassigned'] = item.count;
  }

  return { ...stats, byBrand };
};
