'use strict';

const mongoose = require('mongoose');

const employeeSchema = new mongoose.Schema({
  employeeId: { type: String, required: true, trim: true, uppercase: true, maxlength: 64, unique: true },
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  mobile: { type: String, required: true, match: /^\+[1-9]\d{7,14}$/, unique: true },
  email: { type: String, trim: true, lowercase: true, unique: true, sparse: true },
  registration: { type: mongoose.Schema.Types.ObjectId, ref: 'Registration', unique: true, sparse: true },
  selfie_asset: { type: String, select: false },
  card_reference: { type: String, unique: true, sparse: true, select: false },
  card_version: Number,
  card_revoked_at: { type: Date, default: null },
  last_login_at: Date,
  mobileVerifiedAt: { type: Date, required: true },
  role: { type: String, required: true, enum: ['EXECUTIVE', 'ADMIN'], default: 'EXECUTIVE' },
  status: {
    type: String, required: true, default: 'PENDING_APPROVAL',
    enum: ['PENDING_APPROVAL', 'ACTIVE', 'SUSPENDED', 'REJECTED'],
  },
}, { timestamps: true, versionKey: false });

employeeSchema.statics.canSignIn = employee =>
  Boolean(employee.mobileVerifiedAt) && employee.role === 'EXECUTIVE' &&
  ['PENDING_APPROVAL', 'ACTIVE'].includes(employee.status);

module.exports = mongoose.model('Employee', employeeSchema);


