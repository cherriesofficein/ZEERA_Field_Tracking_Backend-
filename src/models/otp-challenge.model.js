'use strict';

const mongoose = require('mongoose');

const challengeSchema = new mongoose.Schema({
  mobile: { type: String, required: true, unique: true, match: /^\+[1-9]\d{7,14}$/ },
  challengeId: { type: String, required: true, unique: true },
  requestDigest: { type: String, unique: true, sparse: true },
  purpose: { type: String, required: true, enum: ['REGISTER', 'LOGIN'] },
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
  employeeId: { type: String, maxlength: 64 },
  fullName: { type: String, maxlength: 120 },
  registrationDigest: { type: String, select: false },
  registrationExpiresAt: Date,
  registrationKey: { type: String, select: false },
  providerSession: { type: String, select: false },
  state: { type: String, required: true, enum: ['SENDING', 'SENT', 'CONSUMED', 'FAILED'] },
  attempts: { type: Number, required: true, min: 0 },
  sends: { type: [Date], required: true },
  expiresAt: { type: Date, required: true },
  purgeAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

challengeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('OtpChallenge', challengeSchema);

