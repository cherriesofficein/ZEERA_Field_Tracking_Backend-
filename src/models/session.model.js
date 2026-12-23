'use strict';

const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
  refreshDigest: { type: String, required: true, select: false, match: /^[a-f0-9]{64}$/ },
  captureDigest: { type: String, unique: true, sparse: true, select: false },
  biometricVerifiedAt: Date,
  cardVersion: Number,
  expiresAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ employee: 1, revokedAt: 1 });

module.exports = mongoose.model('Session', sessionSchema);


