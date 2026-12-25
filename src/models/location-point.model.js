'use strict';

const mongoose = require('mongoose');
const point = new mongoose.Schema({
  type: { type: String, enum: ['Point'], required: true },
  coordinates: { type: [Number], required: true },
}, { _id: false });

const schema = new mongoose.Schema({
  executive_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
  duty_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Duty', required: true },
  event_id: { type: String, required: true, unique: true },
  captured_at: { type: Date, required: true },
  received_at: { type: Date, required: true },
  location: { type: point, required: true },
  accuracy_m: { type: Number, required: true },
}, { versionKey: false });

schema.index({ duty_id: 1, captured_at: 1, _id: 1 });
schema.index({ location: '2dsphere' });

module.exports = mongoose.model('LocationPoint', schema);
