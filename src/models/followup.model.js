'use strict';

const { Schema, model } = require('mongoose');
const schema = new Schema({
  lead_id: { type: Schema.Types.ObjectId, ref: 'RestaurantLead', required: true },
  owner_id: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
  due_at: { type: Date, required: true },
  status: { type: String, enum: ['OPEN', 'COMPLETED', 'CANCELLED'], default: 'OPEN' },
}, { timestamps: true, versionKey: false });

schema.index({ due_at: 1, _id: 1 });
schema.index({ owner_id: 1, due_at: 1, _id: 1 });
schema.index({ lead_id: 1, status: 1 });

module.exports = model('Followup', schema);
