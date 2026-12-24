'use strict';

const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  executive_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
  territory_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Territory', required: true },
  valid_from: { type: Date, required: true },
  valid_to: { type: Date, default: null },
  assigned_by: { type: String, required: true, maxlength: 120 },
  status: { type: String, enum: ['assigned', 'ended', 'cancelled'], default: 'assigned' },
}, { timestamps: true, versionKey: false });

schema.index({ territory_id: 1, status: 1, valid_from: 1, valid_to: 1 });
schema.index({ executive_id: 1, status: 1, valid_from: 1, valid_to: 1 });

module.exports = mongoose.model('TerritoryAssignment', schema);
