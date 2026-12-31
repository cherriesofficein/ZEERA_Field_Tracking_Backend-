'use strict';

const { Schema, model } = require('mongoose');
const id = (ref, required = true) => ({ type: Schema.Types.ObjectId, ref, required });
const partnerId = { type: String, required: true, unique: true };
const schema = new Schema({
  partner_id: partnerId,
  application_ref: { type: String, required: true, unique: true },
  lead_id: id('RestaurantLead'),
  executive_id: id('Employee'),
  approval_source: { type: String, enum: ['ADMIN', 'PARTNER'], default: 'PARTNER' },
  status: { type: String, enum: ['SUBMITTED', 'CORRECTION_REQUIRED', 'REJECTED', 'APPROVED'], default: 'SUBMITTED' },
  partner_status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'NOT_REQUIRED'], default: 'PENDING' },
  attribution_status: { type: String, enum: ['PENDING', 'DISPUTED', 'CONFIRMED'], default: 'PENDING' },
  correction_reason: String,
  approved_at: Date,
  source_event_id: String,
  partner_updated_at: Date,
  revision: { type: Number, default: 0, select: false },
}, { collection: 'onboarding_links', timestamps: true, versionKey: false });
schema.index({ status: 1, _id: -1 });
schema.index({ executive_id: 1, _id: -1 });

const claim = new Schema({
  onboarding_id: id('Onboarding'),
  lead_id: id('RestaurantLead'),
  executive_id: id('Employee'),
}, { timestamps: true, versionKey: false });
claim.index({ onboarding_id: 1, lead_id: 1, executive_id: 1 }, { unique: true });
claim.index({ lead_id: 1, _id: 1 });

const audit = new Schema({
  onboarding_id: id('Onboarding'),
  action: { type: String, required: true },
  actor: { type: String, required: true },
  reason: String,
  claim_id: id('OnboardingClaim', false),
  source_event_id: String,
}, { timestamps: true, versionKey: false });
audit.index({ onboarding_id: 1, _id: -1 });

const event = new Schema({
  source_event_id: { type: String, required: true, unique: true },
  payload_hash: { type: String, required: true },
  processed_at: { type: Date, required: true },
}, { collection: 'integration_events', versionKey: false });

const credit = new Schema({
  partner_id: { ...partnerId },
  onboarding_id: id('Onboarding'),
  lead_id: id('RestaurantLead'),
  executive_id: id('Employee'),
  source_event_id: { type: String, required() { return this.approval_source !== 'ADMIN'; } },
  approval_source: { type: String, enum: ['ADMIN', 'PARTNER'], default: 'PARTNER' },
  credited_at: { type: Date, required: true },
  executive_name: { type: String, trim: true, maxlength: 120 },
  restaurant_name: { type: String, trim: true, maxlength: 160 },
  claim_id: id('OnboardingClaim', false),
  commission_month: { type: String, match: /^[1-9]\d{3}-(0[1-9]|1[0-2])$/ },
  commission_amount_paise: { type: Number, min: 1, validate: Number.isSafeInteger },
  remarks: String,
  revision: { type: Number, default: 0, select: false },
}, { collection: 'commission_events', versionKey: false });
credit.index({ executive_id: 1, onboarding_id: 1 });
credit.index({ executive_id: 1, _id: -1 });
credit.index({ executive_id: 1, commission_month: 1, _id: -1 });
claim.index({ executive_id: 1, createdAt: 1 });

const ledger = new Schema({
  commission_id: id('OnboardingCommissionEvent'),
  executive_id: id('Employee'),
  commission_month: String,
  type: { type: String, enum: ['PAYMENT', 'REVERSAL'], required: true },
  amount_paise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  reference: String,
  reason: String,
  event_at: { type: Date, required: true },
  request_id: { type: String, required: true, unique: true },
}, { collection: 'commission_ledger', versionKey: false });
ledger.index({ commission_id: 1, type: 1 });
ledger.index({ commission_id: 1 }, { unique: true, partialFilterExpression: { type: 'REVERSAL' } });
ledger.index({ executive_id: 1, type: 1, commission_month: 1, _id: -1 });

module.exports = {
  Onboarding: model('Onboarding', schema),
  Claim: model('OnboardingClaim', claim),
  Audit: model('OnboardingAudit', audit),
  Event: model('PartnerIntegrationEvent', event),
  Credit: model('OnboardingCommissionEvent', credit),
  Ledger: model('CommissionLedgerEntry', ledger),
};
