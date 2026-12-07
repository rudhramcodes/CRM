import Client, { NOT_DELETED } from './client.model.js';
import paginate, { getPaginationMeta, escapeRegex } from '../../utils/pagination.js';

export const create = async (data) => {
  return Client.create(data);
};

// Finds deleted clients too: the service decides who may see them.
export const findById = async (id) => {
  return Client.findById(id)
    .populate('convertedFrom', 'name email source status')
    .populate('notes.createdBy', 'name email avatar role')
    .populate('createdBy', 'name email')
    .populate('deletedBy', 'name')
    .populate('user', 'name email role isActive onboardingCompleted');
};

// Live clients only, so a new or won lead never attaches to a deleted client.
// A person can be a client of several ventures, one client (and client ID) in each.
export const findByEmail = async (email, brand) => {
  return Client.findOne({ email, brand, ...NOT_DELETED });
};

export const findOneByUser = async (userId) => {
  return Client.findOne({ user: userId });
};

// Deleted clients keep their GST number; a live holder sorts first (missing/false before true).
export const findByGst = async (gstNumber) => {
  return Client.findOne({ gstNumber }).sort({ isDeleted: 1 });
};

export const findAll = async (query = {}, options = {}) => {
  const { page, limit, skip, sort } = paginate(options);

  const filter = query.deleted ? { isDeleted: true } : { ...NOT_DELETED };

  if (query.search) {
    const searchRegex = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [
      { clientId: searchRegex },
      { companyName: searchRegex },
      { contactPerson: searchRegex },
      { email: searchRegex },
      { gstNumber: searchRegex },
    ];
  }

  if (query.status) {
    filter.status = query.status;
  }

  if (query.brand) {
    filter.brand = query.brand;
  }

  const [clients, total] = await Promise.all([
    Client.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate('convertedFrom', 'name email source status'),
    Client.countDocuments(filter),
  ]);

  return { clients, pagination: getPaginationMeta(total, page, limit) };
};

export const updateById = async (id, data) => {
  return Client.findByIdAndUpdate(id, data, { new: true, runValidators: true })
    .populate('convertedFrom', 'name email source status')
    .populate('notes.createdBy', 'name email avatar role');
};

export const softDeleteById = async (id, userId) => {
  return Client.findByIdAndUpdate(id, { isDeleted: true, deletedAt: new Date(), deletedBy: userId }, { new: true });
};

export const restoreById = async (id) => {
  return Client.findByIdAndUpdate(id, { isDeleted: false, deletedAt: null, deletedBy: null }, { new: true });
};

// Erases the record. Only for a lead's unused automatic client, which nothing links to.
export const hardDeleteById = async (id) => {
  return Client.findByIdAndDelete(id);
};

export const countByStatus = async () => {
  return Client.aggregate([
    { $match: { ...NOT_DELETED } },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
      },
    },
  ]);
};

// Per venture and status: lists filter by status, so their venture counts must too.
export const countByBrand = async () => {
  return Client.aggregate([
    { $match: { ...NOT_DELETED } },
    { $group: { _id: { brand: '$brand', status: '$status' }, count: { $sum: 1 } } },
  ]);
};

export const countAll = async (filter = {}) => {
  return Client.countDocuments({ ...NOT_DELETED, ...filter });
};
