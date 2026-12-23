'use strict';

const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  challengeDigest: { type: String, required: true, unique: true, select: false },
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, unique: true },
  cardVersion: { type: Number, required: true },
  cardDigest: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true },
  completedAt: { type: Date, default: null },
  consumedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('LoginChallenge', schema);

