'use strict';

const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  pin: { type: String, required: true, unique: true, match: /^[1-9][0-9]{5}$/ },
  name: { type: String, required: true, maxlength: 120 },
  city: { type: String, required: true, maxlength: 120 },
  active: { type: Boolean, default: true },
  boundary: mongoose.Schema.Types.Mixed,
  assignment_revision: { type: Number, default: 0, select: false },
}, { timestamps: true, versionKey: false });

module.exports = mongoose.model('Territory', schema);
