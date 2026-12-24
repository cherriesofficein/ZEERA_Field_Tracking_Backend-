'use strict';

const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  executive_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
  assignment_id: { type: mongoose.Schema.Types.ObjectId, ref: 'TerritoryAssignment', required: true },
  territory_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Territory', required: true },
  pin: { type: String, required: true, match: /^[1-9][0-9]{5}$/ },
  started_at: { type: Date, required: true },
  status: { type: String, enum: ['active', 'ended'], default: 'active' },
  start_key: { type: String, required: true, select: false },
}, { timestamps: true, versionKey: false });

schema.index({ executive_id: 1, start_key: 1 }, { unique: true });
schema.index({ executive_id: 1 }, { unique: true, partialFilterExpression: { status: 'active' } });

module.exports = mongoose.model('Duty', schema);
