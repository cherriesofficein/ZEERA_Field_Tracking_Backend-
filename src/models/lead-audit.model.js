'use strict';

const { Schema, model } = require('mongoose');
const schema = new Schema({
  lead_id: { type: Schema.Types.ObjectId, ref: 'RestaurantLead', required: true },
  visit_id: { type: Schema.Types.ObjectId, ref: 'Visit' },
  actor: { type: String, required: true },
  action: { type: String, enum: ['EDIT', 'DUPLICATE_REVIEW', 'VISIT_CORRECTION'], required: true },
  details: { type: Schema.Types.Mixed, required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ lead_id: 1, action: 1, _id: 1 });
schema.index({ visit_id: 1, _id: 1 });

module.exports = model('LeadAudit', schema);
