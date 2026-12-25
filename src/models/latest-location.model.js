'use strict';

const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  executive_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, unique: true },
  duty_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Duty', required: true },
  last_fix_at: { type: Date, required: true },
  location: {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true },
  },
  accuracy_m: { type: Number, required: true },
}, { versionKey: false });

schema.index({ duty_id: 1 });

schema.index({ location: '2dsphere' });

module.exports = mongoose.model('LatestLocation', schema);
