import mongoose from 'mongoose';

const noteSchema = new mongoose.Schema(
  {
    text: {
      type: String,
      required: [true, 'Note text is required'],
      trim: true,
      maxlength: 2000,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true },
);

const addressSchema = new mongoose.Schema(
  {
    street: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    state: { type: String, trim: true, default: '' },
    pincode: { type: String, trim: true, default: '' },
    country: { type: String, trim: true, default: 'India' },
  },
  { _id: false },
);

const clientSchema = new mongoose.Schema(
  {
    clientId: {
      type: String,
      unique: true,
      trim: true,
      default: null,
    },
    brand: {
      type: String,
      enum: ['panigrahna', 'aghori', 'house_of_joggi', 'damrru', 'tandavs', 'kapaalik', 'kalyannam'],
      required: [true, 'Brand/venture is required'],
      trim: true,
    },
    companyName: {
      type: String,
      required: [true, 'Company name is required'],
      trim: true,
      minlength: 2,
      maxlength: 200,
    },
    contactPerson: {
      type: String,
      required: [true, 'Contact person name is required'],
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      index: true,
      trim: true,
      lowercase: true,
    },
    phone: {
      type: String,
      trim: true,
      default: null,
    },
    gstNumber: {
      type: String,
      trim: true,
      default: null,
    },
    panNumber: {
      type: String,
      trim: true,
      default: null,
    },
    address: {
      type: addressSchema,
      default: () => ({}),
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
    },
    convertedFrom: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Lead',
      default: null,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      // Leave absent until a portal user is attached. Explicit null values
      // are still indexed by MongoDB's unique sparse index.
    },
    portalInviteToken: {
      type: String,
      select: false,
      default: null,
    },
    portalInviteExpires: {
      type: Date,
      select: false,
      default: null,
    },
    notes: [noteSchema],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    // Soft delete: the record stays so invoices, payments, projects and meetings keep their client.
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  },
);

clientSchema.index({ status: 1 });
clientSchema.index({ createdAt: -1 });
clientSchema.index({ user: 1 }, { unique: true, sparse: true });
clientSchema.index({ companyName: 'text', email: 'text', contactPerson: 'text' });
clientSchema.index({ isDeleted: 1 });

// Live clients. `$ne: true` also matches clients saved before the field existed, so no backfill is needed.
// Lookups that feed linked records (invoice filters by venture, revenue, populate) must not use it.
export const NOT_DELETED = { isDeleted: { $ne: true } };
export const DELETED_CLIENT_MESSAGE = 'This client was deleted. A super admin can restore it.';

const Client = mongoose.model('Client', clientSchema);

export default Client;
