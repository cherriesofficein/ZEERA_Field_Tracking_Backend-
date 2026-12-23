const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  full_name: { type: String, required: true },
  mobile_number: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  application_reference: { type: String, required: true, unique: true },
  credential_digest: { type: String, required: true, unique: true, select: false },
  verification_digest: { type: String, select: false },
  request_digest: { type: String, required: true, select: false },
  selfie_asset: { type: String, required: true, select: false },
  status: { type: String, enum: ['pending','approved','correction_required','rejected'], default: 'pending' },
  correction_fields: { type: [String], default: [] },
  executive_id: { type: String, unique: true, sparse: true },
  approved_at: Date,
  correction_reason: String
}, { timestamps: true });
module.exports = mongoose.model('Registration', schema);


