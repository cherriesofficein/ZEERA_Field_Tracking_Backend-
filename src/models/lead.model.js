'use strict';

const { Schema, model } = require('mongoose');
const stages = [ 'INTERESTED', 'FOLLOW_UP', 'DOCUMENTS_PENDING', 'NOT_INTERESTED' , 'ONBORDING COMPLETE', 'ONBORDING INCOMPLETE', 'NEW' ];
const schema = new Schema({
  name: { type: String, required: true },
  name_key: { type: String, required: true, select: false },
  contact_name: String,
  normalized_phone: String,
  address: String,
  address_key: { type: String, select: false },
  pin: { type: String, required: true },
  assigned_executive_id: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
  stage: { type: String, enum: stages, default: 'NEW' },
  stage_at: { type: Date, select: false },
  has_image: { type: Boolean, default: false },
  image_asset: { type: String, select: false },
  partner_id: { type: Schema.Types.ObjectId, default: null },
  revision: { type: Number, default: 0, select: false },
}, { collection: 'restaurant_leads', timestamps: true, versionKey: false });

schema.index({ normalized_phone: 1, _id: 1 });
schema.index({ name_key: 1, _id: 1 });
schema.index({ address_key: 1, _id: 1 });
schema.index({ assigned_executive_id: 1, _id: 1 });

module.exports = { Lead: model('RestaurantLead', schema), stages };
