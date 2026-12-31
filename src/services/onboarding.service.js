'use strict';

const mongoose = require('mongoose');
const { Lead } = require('../models/lead.model');
const Employee = require('../models/employee.model');
const { Onboarding, Claim, Audit, Event, Credit, Ledger } = require('../models/onboarding.model');
const { ApiError } = require('../utils/api-error');
const { lookup } = require('../validators/onboarding.validator');

const invalidPartner = () => new ApiError(422, 'PARTNER_REFERENCE_INVALID', 'The application could not be verified for this restaurant.');
const unavailable = () => new ApiError(503, 'PARTNER_UNAVAILABLE', 'Restaurant partner integration is temporarily unavailable.');
const missing = () => new ApiError(404, 'ONBOARDING_NOT_FOUND', 'Onboarding not found.');

async function verifyApplication(config, applicationRef) {
  const url = URL.parse(config.PARTNER_LOOKUP_URL ?? '');
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || !config.PARTNER_LOOKUP_TOKEN) {
    throw unavailable();
  }
  url.searchParams.set('application_ref', applicationRef);
  let response;
  try {
    response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + config.PARTNER_LOOKUP_TOKEN, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw unavailable();
  }
  if (response.status === 404) throw invalidPartner();
  if (!response.ok) throw unavailable();
  const result = lookup.safeParse(await response.json().catch(() => null));
  if (!result.success || result.data.application_ref !== applicationRef) throw unavailable();
  return result.data;
}

// Retries collisions between concurrent first writes to unique indexes.
async function transaction(work) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await mongoose.connection.transaction(work);
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (attempt === 2) throw new ApiError(409, 'ONBOARDING_CONFLICT', 'Onboarding was updated concurrently. Retry the request.');
    }
  }
}

function lock(filter, session) {
  return Onboarding.findOneAndUpdate(filter, { $inc: { revision: 1 } },
    { session, timestamps: false, returnDocument: 'after' });
}

function view(row) {
  const data = typeof row.toObject === 'function' ? row.toObject() : { ...row };
  delete data.revision;
  if (data.approval_source === 'ADMIN' && data.partner_status === 'NOT_REQUIRED') {
    data.partner_id = null;
    data.application_ref = null;
  }
  return data;
}

async function log(row, data, session) {
  await Audit.create([{ onboarding_id: row._id, ...data }], { session });
}

function commissionView(credit) {
  if (credit?.commission_month == null || credit.commission_amount_paise == null) return null;
  return {
    commission_month: credit.commission_month,
    commission_amount_paise: credit.commission_amount_paise,
    executive_name: credit.executive_name ?? null,
    restaurant_name: credit.restaurant_name ?? null,
  };
}

function executiveImagePath(employee) {
  return employee?.registration
    ? '/api/v1/admin/registrations/' + employee.registration + '/selfie'
    : null;
}

function restaurantImagePath(restaurant) {
  return restaurant?.has_image
    ? '/api/v1/admin/leads/' + restaurant._id + '/image'
    : null;
}

function adminCommissionView(credit, executive, restaurant) {
  const commission = commissionView(credit);
  return commission ? {
    ...commission,
    commission_id: credit._id,
    executive_image_path: executiveImagePath(executive),
    restaurant_image_path: restaurantImagePath(restaurant),
  } : null;
}

async function finalize(row, input, session) {
  const executive = await Employee.findById(row.executive_id).select('fullName registration').session(session).lean();
  if (!executive?.fullName) {
    throw new ApiError(409, 'EXECUTIVE_NAME_UNAVAILABLE', 'The credited executive record has no name.');
  }
  const restaurant = await Lead.findById(row.lead_id).select('name has_image').session(session).lean();
  if (!restaurant?.name) {
    throw new ApiError(409, 'RESTAURANT_NAME_UNAVAILABLE', 'The restaurant lead has no name.');
  }
  const approvedAt = new Date();
  const [credit] = await Credit.create([{
    partner_id: row.partner_id, onboarding_id: row._id, lead_id: row.lead_id,
    executive_id: row.executive_id, source_event_id: row.source_event_id, credited_at: approvedAt,
    approval_source: row.approval_source,
    executive_name: executive.fullName,
    restaurant_name: restaurant.name,
    claim_id: input.claim_id, commission_month: input.commission_month,
    commission_amount_paise: input.commission_amount_paise, remarks: input.remarks || undefined,
  }], { session });
  row.approved_at = approvedAt;
  row.status = 'APPROVED';
  return adminCommissionView(credit, executive, restaurant);
}

const completedLeadStage = 'ONBORDIN_COMPLETE';

function linkReceipt(onboarding, claim, leadStage) {
  return {
    id: onboarding._id,
    claim_id: claim._id,
    status: onboarding.status === 'SUBMITTED' && leadStage === completedLeadStage
      ? 'onbording_complete'
      : onboarding.status,
    onboarding_status: onboarding.status,
    attribution_status: onboarding.attribution_status,
    correction_reason: onboarding.correction_reason ?? null,
    lead_stage: leadStage,
    approval_source: onboarding.approval_source ?? 'PARTNER',
    partner_status: onboarding.partner_status,
  };
}

async function link(config, executive, input) {
  if (!await Lead.exists({ _id: input.lead_id, assigned_executive_id: executive })) {
    throw new ApiError(404, 'LEAD_NOT_FOUND', 'Lead not found.');
  }
  const partner = await verifyApplication(config, input.application_ref);
  return transaction(async session => {
    const lead = await Lead.findOneAndUpdate({ _id: input.lead_id, assigned_executive_id: executive },
      { $inc: { revision: 1 } }, { session, timestamps: false }).select('+stage_at').lean();
    if (!lead) throw new ApiError(404, 'LEAD_NOT_FOUND', 'Lead not found.');
    return linkVerifiedApplication(lead, executive, partner, session);
  });
}

async function linkVerifiedApplication(lead, executive, partner, session, stageAt = new Date()) {
  if (lead.partner_id ? String(lead.partner_id) !== partner.partner_id :
      !lead.normalized_phone || lead.normalized_phone !== partner.restaurant_phone) throw invalidPartner();

  const prior = await Claim.findOne({ lead_id: lead._id }).sort({ _id: -1 }).session(session).lean();
  if (await Onboarding.exists({
    approval_source: 'ADMIN',
    $or: [{ partner_id: adminReviewKey(lead, partner.partner_id) },
      { partner_id: adminReviewKey(lead) }, { _id: prior?.onboarding_id ?? null }],
  }).session(session)) {
    throw new ApiError(409, 'PARTNER_LINK_CONFLICT', 'This restaurant is already in the admin review workflow.');
  }

  let onboarding = await lock({ partner_id: partner.partner_id }, session);
  if (onboarding && onboarding.application_ref !== partner.application_ref ||
      !onboarding && await Onboarding.exists({ application_ref: partner.application_ref }).session(session)) {
    throw new ApiError(409, 'PARTNER_LINK_CONFLICT', 'The application or restaurant is already linked.');
  }
  if (!onboarding) {
    [onboarding] = await Onboarding.create([{
      partner_id: partner.partner_id, application_ref: partner.application_ref,
      lead_id: lead._id, executive_id: executive,
    }], { session });
  }
  return addClaim(onboarding, lead, executive, session, stageAt, 'LINK');
}

function adminReviewKey(lead, partnerId = lead.partner_id) {
  return partnerId ? '@visit/partner/' + partnerId : '@visit/lead/' + lead._id;
}

async function submitVisitForReview(lead, executive, session, stageAt) {
  const prior = await Claim.findOne({ lead_id: lead._id }).sort({ _id: -1 }).session(session).lean();
  const key = adminReviewKey(lead);
  const choices = [{ partner_id: key }];
  if (lead.partner_id) choices.push({ partner_id: String(lead.partner_id) });
  if (prior) choices.push({ _id: prior.onboarding_id });
  let row = await lock({ $or: choices }, session);
  if (!row) {
    // Reserve an internal key in the existing unique indexes without making up a partner reference.
    [row] = await Onboarding.create([{
      partner_id: key, application_ref: key, lead_id: lead._id, executive_id: executive,
      approval_source: 'ADMIN', partner_status: 'NOT_REQUIRED',
    }], { session });
  }
  return addClaim(row, lead, executive, session, stageAt, 'VISIT_SUBMITTED');
}

async function addClaim(onboarding, lead, executive, session, stageAt, action) {
  const candidate = { onboarding_id: onboarding._id, lead_id: lead._id, executive_id: executive };
  const existing = await Claim.exists(candidate).session(session);
  if (existing) return linkReceipt(onboarding, existing, lead.stage);
  if (onboarding.status === 'APPROVED' || (onboarding.approval_source === 'ADMIN' && onboarding.status === 'REJECTED')) {
    throw new ApiError(409, 'PARTNER_ALREADY_CREDITED', 'Attribution has already been finalized for this restaurant.');
  }
  if (await Claim.exists({ onboarding_id: onboarding._id }).session(session)) {
    onboarding.attribution_status = 'DISPUTED';
    await onboarding.save({ session });
  }
  const [claim] = await Claim.create([candidate], { session });
  const updateStage = !lead.stage_at || stageAt > lead.stage_at;
  if (updateStage) {
    await Lead.updateOne({ _id: lead._id }, {
      $set: { stage: completedLeadStage, stage_at: stageAt },
    }, { session, runValidators: true });
  }
  await log(onboarding, { action, actor: String(executive), claim_id: claim._id }, session);
  return linkReceipt(onboarding, claim, updateStage ? completedLeadStage : lead.stage);
}

async function review(id, input) {
  return transaction(async session => {
    const row = await lock({ _id: id }, session);
    if (!row) throw missing();
    const approving = input.decision === 'APPROVE';
    if (row.status === 'APPROVED') {
      if (approving) {
        const existing = await Credit.findOne({ partner_id: row.partner_id, onboarding_id: row._id,
          claim_id: input.claim_id, commission_month: input.commission_month,
          commission_amount_paise: input.commission_amount_paise, remarks: input.remarks || null,
        }).session(session).lean();
        if (existing) {
          const executive = await Employee.findById(existing.executive_id).select('registration').session(session).lean();
          const restaurant = await Lead.findById(existing.lead_id).select('has_image').session(session).lean();
          return { ...view(row), commission: adminCommissionView(existing, executive, restaurant) };
        }
      }
      throw new ApiError(409, 'ONBOARDING_FINALIZED', 'Approved onboarding is final.');
    }
    if (row.approval_source === 'ADMIN' && row.status === 'REJECTED') {
      if (input.decision === 'REJECT' && row.correction_reason === input.reason) return view(row);
      throw new ApiError(409, 'ONBOARDING_FINALIZED', 'Rejected onboarding is final.');
    }
    if (input.decision === 'REJECT') {
      if (row.approval_source !== 'ADMIN') {
        throw new ApiError(409, 'PARTNER_REVIEW_REQUIRED', 'Use the partner workflow for this onboarding.');
      }
      row.status = 'REJECTED';
      row.correction_reason = input.reason;
      await row.save({ session });
      await log(row, { action: 'REJECT', actor: 'admin-portal', reason: input.reason }, session);
      return view(row);
    }
    if (approving && row.approval_source !== 'ADMIN' && (row.partner_status !== 'APPROVED' || !row.source_event_id)) {
      throw new ApiError(409, 'PARTNER_APPROVAL_REQUIRED', 'Wait for the restaurant partner to confirm approval.');
    }
    if (approving || input.decision === 'CONFIRM_ATTRIBUTION') {
      const claim = await Claim.findOne({ _id: input.claim_id, onboarding_id: id }).session(session).lean();
      if (!claim) throw new ApiError(404, 'CLAIM_NOT_FOUND', 'Attribution claim not found.');
      row.lead_id = claim.lead_id;
      row.executive_id = claim.executive_id;
      row.attribution_status = 'CONFIRMED';
      if (row.status === 'CORRECTION_REQUIRED') {
        row.status = 'SUBMITTED';
        row.correction_reason = undefined;
      }
    } else {
      row.attribution_status = 'DISPUTED';
      if (input.decision === 'REQUEST_CORRECTION' && row.status !== 'REJECTED') {
        row.status = 'CORRECTION_REQUIRED';
        row.correction_reason = input.reason;
      }
    }
    const commission = approving ? await finalize(row, input, session) : null;
    await row.save({ session });
    await log(row, { action: input.decision, actor: 'admin-portal',
      reason: approving ? input.remarks : input.reason, claim_id: input.claim_id }, session);
    return approving ? { ...view(row), commission } : view(row);
  });
}

async function receive(input, payloadHash) {
  return transaction(async session => {
    const duplicate = await Event.findOne({ source_event_id: input.source_event_id }).session(session).lean();
    if (duplicate) {
      if (duplicate.payload_hash !== payloadHash) {
        throw new ApiError(409, 'EVENT_ID_CONFLICT', 'This source event ID already exists with a different payload.');
      }
      return { replayed: true };
    }

    const row = await lock({ partner_id: input.partner_id, application_ref: input.application_ref }, session);
    if (!row) throw new ApiError(409, 'APPLICATION_NOT_LINKED', 'Link the verified application before delivering events.');
    if (row.partner_updated_at?.getTime() === input.occurred_at.getTime() && row.partner_status !== input.status) {
      throw new ApiError(409, 'EVENT_ORDER_CONFLICT', 'Conflicting partner events share a timestamp.');
    }
    if (row.status === 'APPROVED' && input.status === 'REJECTED' && input.occurred_at > row.partner_updated_at) {
      throw new ApiError(409, 'ONBOARDING_FINALIZED', 'This onboarding already generated a commission event.');
    }
    const apply = row.status !== 'APPROVED' && (!row.partner_updated_at || input.occurred_at > row.partner_updated_at);
    if (apply) {
      row.partner_status = input.status;
      row.partner_updated_at = input.occurred_at;
      row.source_event_id = input.source_event_id;
      if (input.status === 'REJECTED') {
        row.status = 'REJECTED';
        row.correction_reason = input.reason;
        row.attribution_status = 'PENDING';
      } else if (row.status === 'REJECTED') {
        row.status = 'SUBMITTED';
        row.correction_reason = undefined;
      }
      await row.save({ session });
    }
    await log(row, { action: apply ? 'PARTNER_' + input.status : 'PARTNER_EVENT_IGNORED', actor: 'restaurant-backend',
      reason: input.reason, source_event_id: input.source_event_id }, session);
    await Event.create([{ source_event_id: input.source_event_id, payload_hash: payloadHash, processed_at: new Date() }], { session });
    return { replayed: false, status: row.status };
  });
}

async function paginate(model, filter, query) {
  if (query.after) filter._id = { $lt: query.after };
  const rows = await model.find(filter).sort({ _id: -1 }).limit(query.limit + 1).lean();
  const items = rows.slice(0, query.limit);
  return { items, next_cursor: rows.length > query.limit ? items.at(-1)._id : null };
}

async function list({ status, executive_id, ...page }) {
  const result = await paginate(Onboarding, { ...(status && { status }), ...(executive_id && { executive_id }) }, page);
  const approved = result.items.filter(row => row.status === 'APPROVED');
  const credits = approved.length ? await Credit.find({ onboarding_id: { $in: approved.map(row => row._id) } })
    .select('onboarding_id').lean() : [];
  const byOnboarding = new Map(credits.map(credit => [String(credit.onboarding_id), credit._id]));
  return { ...result, items: result.items.map(row => ({
    ...view(row), commission_id: byOnboarding.get(String(row._id)) ?? null,
  })) };
}

async function history(id, query, model) {
  if (!await Onboarding.exists({ _id: id })) throw missing();
  return paginate(model, { onboarding_id: id }, query);
}

async function claims(id, query) {
  const result = await history(id, query, Claim);
  const [executives, restaurants] = await Promise.all([
    Employee.find({ _id: { $in: result.items.map(row => row.executive_id) } }).select('fullName registration').lean(),
    Lead.find({ _id: { $in: result.items.map(row => row.lead_id) } }).select('name has_image').lean(),
  ]);
  const byExecutive = new Map(executives.map(row => [String(row._id), row]));
  const byRestaurant = new Map(restaurants.map(row => [String(row._id), row]));
  return { ...result, items: result.items.map(row => {
    const executive = byExecutive.get(String(row.executive_id));
    const restaurant = byRestaurant.get(String(row.lead_id));
    return {
      ...row,
      executive_name: executive?.fullName ?? null,
      executive_image_path: executiveImagePath(executive),
      restaurant_name: restaurant?.name ?? null,
      restaurant_image_path: restaurantImagePath(restaurant),
    };
  }) };
}

async function mobileList(executive, query) {
  const claims = await paginate(Claim, { executive_id: executive }, query);
  const ids = claims.items.map(row => row.onboarding_id);
  const [records, credits] = await Promise.all([
    Onboarding.find({ _id: { $in: ids } })
      .select('status attribution_status application_ref correction_reason approval_source partner_status').lean(),
    Credit.find({ onboarding_id: { $in: ids }, executive_id: executive })
      .select('claim_id commission_month commission_amount_paise executive_name restaurant_name').lean(),
  ]);
  const byId = new Map(records.map(row => [String(row._id), view(row)]));
  const byClaim = new Map(credits.map(credit => [String(credit.claim_id), credit]));
  return { ...claims, items: claims.items.map(row => {
    const onboarding = byId.get(String(row.onboarding_id));
    return { ...row, onboarding, commission: onboarding?.status === 'APPROVED'
      ? commissionView(byClaim.get(String(row._id))) : null };
  }) };
}

function earningsPeriod(month) {
  if (!month) return null;
  const [year, monthNumber] = month.split('-').map(Number);
  const indiaOffset = 330 * 60_000;
  return {
    $gte: new Date(Date.UTC(year, monthNumber - 1, 1) - indiaOffset),
    $lt: new Date(Date.UTC(year, monthNumber, 1) - indiaOffset),
  };
}

async function mobileCommissions(executive, { after, limit, month, payment_after }) {
  const { ObjectId } = mongoose.Types;
  const owner = new ObjectId(executive);
  const scope = { executive_id: owner, ...(month && { commission_month: month }) };
  const period = earningsPeriod(month);
  const [[result], pendingCount, rejectedCount, payments] = await Promise.all([
    Credit.aggregate([
      { $match: scope },
      { $sort: { _id: -1 } },
      { $lookup: {
        from: Ledger.collection.name, localField: '_id', foreignField: 'commission_id', as: 'ledger_summary',
        pipeline: [{ $group: {
          _id: null,
          paid: { $sum: { $cond: [{ $eq: ['$type', 'PAYMENT'] }, '$amount_paise', 0] } },
          reversed: { $sum: { $cond: [{ $eq: ['$type', 'REVERSAL'] }, '$amount_paise', 0] } },
          reversed_at: { $max: { $cond: [{ $eq: ['$type', 'REVERSAL'] }, '$event_at', null] } },
        } }],
      } },
      { $set: { ledger_summary: { $first: '$ledger_summary' } } },
      { $set: {
        paid_paise: { $ifNull: ['$ledger_summary.paid', 0] },
        reversed_paise: { $ifNull: ['$ledger_summary.reversed', 0] },
        reversed_at: { $ifNull: ['$ledger_summary.reversed_at', null] },
      } },
      { $set: { net_earned_paise: { $subtract: [{ $ifNull: ['$commission_amount_paise', 0] }, '$reversed_paise'] } } },
      { $set: {
        outstanding_paise: { $max: [0, { $subtract: ['$net_earned_paise', '$paid_paise'] }] },
        overpaid_paise: { $max: [0, { $subtract: ['$paid_paise', '$net_earned_paise'] }] },
      } },
      { $facet: {
        items: [
          ...(after ? [{ $match: { _id: { $lt: new ObjectId(after) } } }] : []),
          { $limit: limit + 1 },
          { $project: {
            onboarding_id: 1, lead_id: 1, restaurant_name: 1, executive_name: 1,
            commission_month: 1, commission_amount_paise: 1, credited_at: 1,
            paid_paise: 1, outstanding_paise: 1, reversed_paise: 1, reversed_at: 1,
          } },
        ],
        totals: [{ $group: {
          _id: null,
          total_commission_paise: { $sum: '$commission_amount_paise' },
          commission_count: { $sum: 1 },
          net_earned_paise: { $sum: '$net_earned_paise' },
          paid_paise: { $sum: '$paid_paise' },
          outstanding_paise: { $sum: '$outstanding_paise' },
          overpaid_paise: { $sum: '$overpaid_paise' },
          reversal_count: { $sum: { $cond: [{ $gt: ['$reversed_paise', 0] }, 1, 0] } },
          missing_amount_count: { $sum: { $cond: [{ $isNumber: '$commission_amount_paise' }, 0, 1] } },
        } }],
      } },
    ]),
    Lead.aggregate([
      { $match: {
        assigned_executive_id: owner,
        stage: 'DOCUMENTS_PENDING',
        ...(period && { $or: [{ stage_at: period }, { stage_at: null, updatedAt: period }] }),
      } },
      { $project: { _id: 1 } },
      { $unionWith: {
        coll: Onboarding.collection.name,
        pipeline: [
          { $match: {
            executive_id: owner,
            status: 'SUBMITTED',
            ...(period && { createdAt: period }),
          } },
          { $project: { _id: '$lead_id' } },
        ],
      } },
      { $group: { _id: '$_id' } },
      { $count: 'count' },
    ]).then(rows => rows[0]?.count ?? 0),
    Onboarding.aggregate([
      { $match: { executive_id: owner, status: 'REJECTED' } },
      { $lookup: {
        from: Audit.collection.name, localField: '_id', foreignField: 'onboarding_id', as: 'admin_rejection',
        pipeline: [
          { $match: { action: 'REJECT', actor: 'admin-portal', ...(period && { createdAt: period }) } },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
      } },
      { $match: { 'admin_rejection.0': { $exists: true } } },
      { $count: 'count' },
    ]).then(rows => rows[0]?.count ?? 0),
    Ledger.find({ ...scope, type: 'PAYMENT', ...(payment_after && { _id: { $lt: payment_after } }) })
      .select('commission_id commission_month amount_paise reference event_at').sort({ _id: -1 }).limit(limit + 1).lean(),
  ]);

  const { total_commission_paise = 0, commission_count = 0, missing_amount_count = 0 } = result.totals[0] ?? {};
  const page = result.items.slice(0, limit);
  const missingNames = page.filter(item => !item.restaurant_name).map(item => item.lead_id);
  const leads = missingNames.length
    ? await Lead.find({ _id: { $in: missingNames } }).select('name').lean()
    : [];
  const names = new Map(leads.map(lead => [String(lead._id), lead.name]));
  const totals = result.totals[0] ?? {};
  const paymentPage = payments.slice(0, limit);
  return {
    currency: 'INR',
    month: month ?? null,
    summary: {
      net_earned_paise: totals.net_earned_paise ?? 0,
      paid_paise: totals.paid_paise ?? 0,
      outstanding_paise: totals.outstanding_paise ?? 0,
      overpaid_paise: totals.overpaid_paise ?? 0,
      approved_count: commission_count - (totals.reversal_count ?? 0),
      pending_count: pendingCount,
      rejected_count: rejectedCount,
      reversal_count: totals.reversal_count ?? 0,
    },
    total_commission_paise,
    commission_count,
    missing_amount_count,
    items: page.map(item => ({
      ...item,
      restaurant_name: item.restaurant_name ?? names.get(String(item.lead_id)) ?? null,
      executive_name: item.executive_name ?? null,
      commission_month: item.commission_month ?? null,
      commission_amount_paise: item.commission_amount_paise ?? null,
      status: item.reversed_at ? 'REVERSED' : 'EARNED',
    })),
    next_cursor: result.items.length > limit ? page.at(-1)._id : null,
    payment_history: {
      items: paymentPage.map(item => ({ ...item, status: 'PAID' })),
      next_cursor: payments.length > limit ? paymentPage.at(-1)._id : null,
    },
  };
}

module.exports = { link, review, receive, list, mobileList, mobileCommissions, verifyApplication, linkVerifiedApplication,
  transaction, submitVisitForReview,
  claims,
  history: (id, query) => history(id, query, Audit) };
