'use strict';

const mongoose = require('mongoose');
const { Lead } = require('../models/lead.model');
const Visit = require('../models/visit.model');
const Followup = require('../models/followup.model');
const Audit = require('../models/lead-audit.model');
const Duty = require('../models/duty.model');
const Assignment = require('../models/territory-assignment.model');
const Employee = require('../models/employee.model');
const { ApiError } = require('../utils/api-error');
const { visitStatus } = require('../validators/leads.validator');
const onboarding = require('./onboarding.service');

const adminActor = 'admin-portal';
const key = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const idOf = value => String(value);
const same = (a, b) => idOf(a) === idOf(b);
const missing = () => new ApiError(404, 'LEAD_NOT_FOUND', 'Lead not found.');

function normalized(fields) {
  const result = { ...fields };
  for (const field of ['name', 'address']) {
    if (fields[field] === undefined) continue;
    const value = key(fields[field]);
    if (!value) throw new ApiError(400, 'INVALID_INPUT', 'Name and address must contain letters or numbers.');
    result[field + '_key'] = value;
  }
  return result;
}

function duplicateFilter(lead) {
  return { $or: [
    ...(lead.normalized_phone ? [{ normalized_phone: lead.normalized_phone }] : []),
    { name_key: lead.name_key },
    ...(lead.address_key ? [{ address_key: lead.address_key }] : []),
  ] };
}

async function getLead(id, owner, session) {
  const filter = { _id: id };
  if (owner) filter.assigned_executive_id = owner;
  const lead = await Lead.findOne(filter).select('+name_key +address_key').session(session ?? null).lean();
  if (!lead) throw missing();
  return lead;
}

async function approvedExecutive(id, session) {
  if (!await Employee.exists({ _id: id, role: 'EXECUTIVE', status: 'ACTIVE' }).session(session ?? null)) {
    throw new ApiError(422, 'INVALID_EXECUTIVE', 'Select an active executive.');
  }
}

async function create(fields, owner) {
  if (!owner) await approvedExecutive(fields.assigned_executive_id);
  const record = normalized(owner ? { ...fields, assigned_executive_id: owner } : fields);
  const lead = await Lead.create(record);
  const possibleDuplicate = Boolean(await Lead.exists({ ...duplicateFilter(record), _id: { $ne: lead._id } }));
  const { name_key, address_key, revision, ...data } = lead.toObject();
  return { ...data, possible_duplicate: possibleDuplicate };
}

async function list(query, owner) {
  const filter = {};
  if (owner || query.executive_id) filter.assigned_executive_id = owner || query.executive_id;
  if (query.stage) filter.stage = query.stage;
  if (query.pin) filter.pin = query.pin;
  if (query.after) filter._id = { $lt: query.after };
  if (query.q) {
    const literal = new RegExp(RegExp.escape(query.q), 'i');
    filter.$or = ['name', 'contact_name', 'address', 'normalized_phone'].map(field => ({ [field]: literal }));
  }
  const rows = await Lead.find(filter).sort({ _id: -1 }).limit(query.limit + 1).lean();
  return page(rows, query.limit);
}

function page(rows, limit) {
  const items = rows.slice(0, limit);
  return { items, next_cursor: rows.length > limit ? items.at(-1)._id : null };
}

async function edit(id, { reason, ...fields }) {
  return mongoose.connection.transaction(async session => {
    const original = await getLead(id, null, session);
    if (fields.assigned_executive_id) await approvedExecutive(fields.assigned_executive_id, session);
    const changes = normalized(fields);
    if (fields.stage) changes.stage_at = new Date();
    const lead = await Lead.findByIdAndUpdate(id, { $set: changes },
      { session, new: true, runValidators: true }).lean();
    await Audit.create([{ lead_id: id, actor: adminActor, action: 'EDIT', details: {
      reason, before: Object.fromEntries(Object.keys(fields).map(field => [field, original[field] ?? null])),
      after: fields,
    } }], { session });
    if (fields.assigned_executive_id && !same(fields.assigned_executive_id, original.assigned_executive_id)) {
      await Followup.updateMany({ lead_id: id, status: 'OPEN' },
        { $set: { owner_id: fields.assigned_executive_id } }, { session });
    }
    return lead;
  });
}

function presentVisit(row) {
  const status = row.visit_status ?? visitStatus(row.outcome);
  return status ? { ...row, visit_status: status } : row;
}

function visitResult(visit, replayed, receipt) {
  const result = { visit: presentVisit(visit), replayed };
  if (!receipt) return result;
  const { status, onboarding_status, approval_source, ...onboardingDetails } = receipt;
  return { ...result, status: 'onbording_complete', onboarding: onboardingDetails };
}

function visitReceipt(existing, owner, input) {
  const { onboarding_submission: submission, ...visit } = existing;
  const idFields = ['lead_id', 'duty_id'];
  if (!same(existing.executive_id, owner) ||
      idFields.some(field => !same(existing[field], input[field])) ||
      existing.checkin_at.getTime() !== input.checkin_at.getTime() ||
      existing.remarks !== input.remarks || (visitStatus(existing.outcome) ?? existing.outcome) !== input.outcome ||
      submission?.application_ref !== input.application_ref) {
    throw new ApiError(409, 'VISIT_EVENT_CONFLICT', 'This visit event ID is already in use.');
  }
  return visitResult(visit, true, submission?.receipt);
}

async function visit(owner, input, partnerConfig) {
  const receivedAt = new Date();
  const { application_ref, ...visitFields } = input;
  const event = Visit.findOne({ event_id: input.event_id }).select('+onboarding_submission');
  let partner;
  const submitsOnboarding = input.visit_status === 'ONBORDIN_COMPLETE';
  if (submitsOnboarding && application_ref) {
    const existing = await event.clone().lean();
    if (existing) return visitReceipt(existing, owner, input);
    if (!await Lead.exists({ _id: input.lead_id, assigned_executive_id: owner })) throw missing();
    partner = await onboarding.verifyApplication(partnerConfig, application_ref);
  }
  const transact = submitsOnboarding ? onboarding.transaction : work => mongoose.connection.transaction(work);
  try {
    return await transact(async session => {
      const existing = await event.clone().session(session).lean();
      if (existing) return visitReceipt(existing, owner, input);
      const duty = await Duty.findOneAndUpdate({ _id: input.duty_id, executive_id: owner },
        { $inc: { tracking_revision: 1 } }, { session, timestamps: false }).lean();
      if (!duty) throw new ApiError(404, 'DUTY_NOT_FOUND', 'Duty not found.');
      const at = input.checkin_at;
      if (at < duty.started_at || at > receivedAt || (duty.ended_at && at > duty.ended_at)) {
        throw new ApiError(422, 'VISIT_OUTSIDE_DUTY', 'Check-in must fall within the duty interval.');
      }
      const assignment = await Assignment.exists({
        _id: duty.assignment_id, executive_id: owner, territory_id: duty.territory_id,
        status: { $in: ['assigned', 'ended'] }, valid_from: { $lte: at },
        $or: [{ valid_to: null }, { valid_to: { $gt: at } }],
      }).session(session);
      if (!assignment) throw new ApiError(409, 'ASSIGNMENT_UNAVAILABLE', 'No valid assignment for this check-in.');
      const lead = await Lead.findOneAndUpdate({ _id: input.lead_id, assigned_executive_id: owner },
        { $inc: { revision: 1 } }, { session, timestamps: false }).select('+stage_at').lean();
      if (!lead) throw missing();
      if (lead.pin !== duty.pin) {
        throw new ApiError(422, 'VISIT_PIN_MISMATCH', 'The lead PIN must match the duty PIN.');
      }
      if (input.visit_status && (!lead.stage_at || at > lead.stage_at)) {
        await Lead.updateOne({ _id: lead._id }, { $set: { stage: input.visit_status, stage_at: at } }, { session });
        lead.stage = input.visit_status;
        lead.stage_at = at;
      }
      let receipt;
      if (submitsOnboarding) {
        receipt = partner
          ? await onboarding.linkVerifiedApplication(lead, owner, partner, session, at)
          : await onboarding.submitVisitForReview(lead, owner, session, at);
      }
      const [row] = await Visit.create([{
        ...visitFields, executive_id: owner, assignment_id: duty.assignment_id,
        ...(receipt && { onboarding_submission: { application_ref, receipt } }),
      }], { session });
      const visit = row.toObject();
      delete visit.onboarding_submission;
      return visitResult(visit, false, receipt);
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = await event.clone().lean();
    if (!existing) throw error;
    return visitReceipt(existing, owner, input);
  }
}

async function visits(id, query, owner) {
  await getLead(id, owner);
  const filter = { lead_id: id };
  if (owner) filter.executive_id = owner;
  if (query.after) filter._id = { $lt: query.after };
  const rows = await Visit.find(filter).sort({ _id: -1 }).limit(query.limit + 1).lean();
  const result = page(rows, query.limit);
  const corrections = await Audit.find({ visit_id: { $in: result.items.map(row => row._id) } })
    .sort({ _id: 1 }).lean();
  const byVisit = Map.groupBy(corrections, row => idOf(row.visit_id));
  return { ...result, items: result.items.map(row => ({ ...presentVisit(row), corrections: byVisit.get(idOf(row._id)) ?? [] })) };
}

async function correctVisit(id, visitId, details) {
  if (!await Visit.exists({ _id: visitId, lead_id: id })) {
    throw new ApiError(404, 'VISIT_NOT_FOUND', 'Visit not found.');
  }
  return Audit.create({ lead_id: id, visit_id: visitId, action: 'VISIT_CORRECTION', actor: adminActor, details });
}

async function createFollowup(owner, input) {
  if (input.due_at <= new Date()) throw new ApiError(422, 'INVALID_DUE_DATE', 'Select a future due date.');
  return mongoose.connection.transaction(async session => {
    const lead = await Lead.findOneAndUpdate({ _id: input.lead_id, assigned_executive_id: owner },
      { $inc: { revision: 1 } }, { session, timestamps: false });
    if (!lead) throw missing();
    const [row] = await Followup.create([{ ...input, owner_id: owner }], { session });
    return row;
  });
}

async function followups(query, owner) {
  const filter = { due_at: { $gte: query.from, $lt: query.to } };
  if (owner || query.owner_id) filter.owner_id = owner || query.owner_id;
  if (query.status) filter.status = query.status;
  return Followup.find(filter).sort({ due_at: 1, _id: 1 })
    .skip((query.page - 1) * query.limit).limit(query.limit).lean();
}

async function closeFollowup(id, status, owner) {
  const filter = { _id: id, status: 'OPEN' };
  if (owner) filter.owner_id = owner;
  const row = await Followup.findOneAndUpdate(filter, { $set: { status } }, { new: true }).lean();
  if (row) return row;
  delete filter.status;
  const existing = await Followup.findOne(filter).lean();
  if (!existing) throw new ApiError(404, 'FOLLOWUP_NOT_FOUND', 'Follow-up not found.');
  if (existing.status === status) return existing;
  throw new ApiError(409, 'FOLLOWUP_CLOSED', 'Follow-up is already closed.');
}

async function duplicates(id, query) {
  const lead = await getLead(id);
  const rows = await Lead.find({ ...duplicateFilter(lead), _id: { $ne: id, ...(query.after && { $lt: query.after }) } })
    .sort({ _id: -1 }).limit(query.limit + 1).lean();
  const result = page(rows, query.limit);
  const reviews = await Audit.find({ lead_id: id, action: 'DUPLICATE_REVIEW',
    'details.related_lead_id': { $in: result.items.map(row => idOf(row._id)) } }).sort({ _id: -1 }).lean();
  const grouped = Map.groupBy(reviews, row => row.details.related_lead_id);
  return { ...result, items: result.items.map(row => ({ ...row, review: grouped.get(idOf(row._id))?.[0] ?? null })) };
}

async function reviewDuplicate(id, details) {
  if (id === details.related_lead_id) throw new ApiError(400, 'INVALID_INPUT', 'Select a different lead.');
  return mongoose.connection.transaction(async session => {
    const lead = await getLead(id, null, session);
    if (!await Lead.exists({ _id: details.related_lead_id, ...duplicateFilter(lead) }).session(session)) {
      throw new ApiError(404, 'DUPLICATE_NOT_FOUND', 'No matching lead found.');
    }
    const [review] = await Audit.create([{ lead_id: id, actor: adminActor, action: 'DUPLICATE_REVIEW', details }], { session });
    return review;
  });
}

module.exports = { create, list, edit, visit, visits, correctVisit, createFollowup, followups, closeFollowup, duplicates, reviewDuplicate };
