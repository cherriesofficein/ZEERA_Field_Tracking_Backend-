'use strict';

const { Schema, model } = require('mongoose');
const reference = ref => ({ type: Schema.Types.ObjectId, ref, required: true, immutable: true });

const schema = new Schema({
  lead_id: reference('RestaurantLead'),
  executive_id: reference('Employee'),
  duty_id: reference('Duty'),
  assignment_id: reference('TerritoryAssignment'),
  checkin_at: { type: Date, required: true, immutable: true },
  remarks: { type: String, required: true, immutable: true },
  outcome: { type: String, required: true, immutable: true },
  visit_status: { type: String, immutable: true },
  onboarding_submission: { type: Schema.Types.Mixed, immutable: true, select: false },
  event_id: { type: String, required: true, immutable: true, unique: true },
}, { timestamps: true, versionKey: false });

schema.index({ lead_id: 1, _id: 1 });
schema.index({ duty_id: 1, checkin_at: 1 });

module.exports = model('Visit', schema);
