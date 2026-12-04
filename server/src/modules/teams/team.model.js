import mongoose from 'mongoose';

// A department (IT, HR) or a brand team. Its lead sees and manages the members' tasks;
// the whole team can also be added to a task in one tap.
const teamSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    kind: { type: String, enum: ['department', 'brand'], default: 'department' },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export default mongoose.model('Team', teamSchema);
