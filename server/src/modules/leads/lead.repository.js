import { parsePhoneNumberFromString } from 'libphonenumber-js';
import Lead from './lead.model.js';
import paginate, { getPaginationMeta, escapeRegex } from '../../utils/pagination.js';

export const create = async (data) => {
  return Lead.create(data);
};

export const insertMany = async (leads) => {
  return Lead.insertMany(leads);
};

export const findById = async (id, isDeleted = false) => {
  return Lead.findOne({ _id: id, isDeleted })
    .populate('assignedTo', 'name email avatar')
    .populate('notes.createdBy', 'name email avatar role')
    .populate('createdBy', 'name email')
    .populate('convertedToClient', 'clientId companyName email phone status brand');
};

export const findByEmail = async (email, brand) => {
  // Keep deleted leads in the check — email + venture has a unique index, so a hidden lead
  // still reserves it; letting this pass would surface an E11000 500 instead of a clean 409.
  return Lead.findOne({ email, brand });
};

// One key per real number (E.164, Indian by default): "098765 43210" and "+91 9876543210" are the same.
export const phoneKey = (phone) => parsePhoneNumberFromString(String(phone || ''), 'IN')?.number || '';

// Phones are stored as typed: narrow by the national digits in the database, then confirm the full number here.
export const findByPhone = async (phone, brand, excludeId) => {
  const parsed = parsePhoneNumberFromString(String(phone || ''), 'IN');
  if (!parsed) return null;
  const candidates = await Lead.find({
    isDeleted: false,
    brand,
    phone: new RegExp(`${parsed.nationalNumber.split('').join('\\D*')}\\D*$`),
    ...(excludeId && { _id: { $ne: excludeId } }),
  }).select('name phone');
  return candidates.find((lead) => phoneKey(lead.phone) === parsed.number) || null;
};

export const findEmails = async (emails) => {
  if (!emails.length) return [];
  return Lead.find({ email: { $in: emails } }, { email: 1, brand: 1 });
};

// The list and the stats share one filter, so the stage counts always match the filtered list.
const buildFilter = (query = {}) => {
  const filter = { isDeleted: false };

  if (query.search) {
    const searchRegex = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [
      { name: searchRegex },
      { email: searchRegex },
      { company: searchRegex },
      { phone: searchRegex },
      { clientId: searchRegex },
    ];
  }

  if (query.status) {
    filter.status = query.status;
  }

  if (query.brand) {
    filter.brand = query.brand;
  }

  if (query.source) {
    filter.source = query.source;
  }

  if (query.assignedTo) {
    filter.assignedTo = query.assignedTo;
  }

  return filter;
};

export const findAll = async (query = {}, options = {}) => {
  const { page, limit, skip, sort } = paginate(options);
  const filter = buildFilter(query);

  const [leads, total] = await Promise.all([
    Lead.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate('assignedTo', 'name email avatar')
      .populate('convertedToClient', 'clientId companyName email phone status brand'),
    Lead.countDocuments(filter),
  ]);

  return { leads, pagination: getPaginationMeta(total, page, limit) };
};

export const updateById = async (id, data) => {
  return Lead.findByIdAndUpdate(id, data, { new: true, runValidators: true })
    .populate('assignedTo', 'name email avatar')
    .populate('notes.createdBy', 'name email avatar role')
    .populate('convertedToClient', 'clientId companyName email phone status brand');
};

export const deleteById = async (id) => {
  return Lead.findByIdAndUpdate(id, { isDeleted: true }, { new: true });
};

export const findLiveByIds = async (ids) => {
  return Lead.find({ _id: { $in: ids }, isDeleted: false }).select('_id convertedToClient');
};

export const deleteMany = async (ids) => {
  return Lead.updateMany({ _id: { $in: ids }, isDeleted: false }, { isDeleted: true });
};

export const updateMany = async (ids, data) => {
  return Lead.updateMany({ _id: { $in: ids }, isDeleted: false }, data);
};

// Aggregations don't cast ids, so callers pass only search/status/brand/source here.
export const countByStatus = async (query = {}) => {
  return Lead.aggregate([
    { $match: buildFilter(query) },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
      },
    },
  ]);
};

export const countByBrand = async (query = {}) => {
  return Lead.aggregate([
    { $match: buildFilter(query) },
    { $group: { _id: '$brand', count: { $sum: 1 } } },
    { $sort: { count: -1 } },
  ]);
};

export const countAll = async (filter = {}) => {
  return Lead.countDocuments(filter);
};
