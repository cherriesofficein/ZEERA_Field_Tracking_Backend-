'use strict';

const { z } = require('zod');
const { stages } = require('../models/lead.model');
const { ApiError } = require('../utils/api-error');

const text = max => z.string().trim().min(1).max(max);
const optionalContact = schema => z.preprocess(value =>
  typeof value === 'string' && !value.trim() ? undefined : value, schema.optional());
const id = z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase());
const date = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const pin = z.string().regex(/^[1-9][0-9]{5}$/);
const stage = z.enum(stages);
function visitStatus(value) {
  const raw = value?.trim().toUpperCase().replace(/[\s-]+/g, '_');
  const normalized = ['ONBOARDING_COMPLETE', 'ONBOARDING_COMPLETED', 'ONBORDING_COMPLETE'].includes(raw)
    ? 'ONBORDIN_COMPLETE' : raw;
  return normalized !== 'NEW' && stages.includes(normalized) ? normalized : undefined;
}
const visitStatusField = text(120).transform(visitStatus).pipe(z.enum(stages.filter(value => value !== 'NEW')));
const phone = z.string().trim().max(30).regex(/^\+?[0-9() -]+$/)
  .transform(value => value.replace(/[() -]/g, ''))
  .transform(value => /^\d{10}$/.test(value) ? '+91' + value : value)
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const fields = { name: text(160), contact_name: optionalContact(text(120)), normalized_phone: optionalContact(phone),
  address: optionalContact(text(500)), pin, stage: stage.optional() };
const adminFields = { ...fields, assigned_executive_id: id, partner_id: id.nullable().optional() };
const cursor = { after: id.optional(), limit: z.coerce.number().int().min(1).max(100).default(25) };
const leadFilters = { ...cursor, q: text(100).optional(), stage: stage.optional(), pin: pin.optional() };
const calendar = { from: date, to: date, page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: cursor.limit, status: z.enum(['OPEN', 'COMPLETED', 'CANCELLED']).optional() };
const validCalendar = value => value.to > value.from && value.to - value.from <= 93 * 86400000;

function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    const field = result.error.issues[0]?.path[0];
    throw new ApiError(400, 'INVALID_INPUT', field ? 'Check field: ' + field + '.' : 'Check request fields and date range.');
  }
  return result.data;
}

module.exports = {
  parse, id,
  cursor: z.strictObject(cursor),
  adminCreate: z.strictObject(adminFields),
  mobileCreate: z.strictObject({ ...fields, visit_status: visitStatusField.optional() })
    .refine(value => !value.stage || !value.visit_status || value.stage === value.visit_status)
    .transform(({ visit_status, ...value }) => ({ ...value, stage: visit_status ?? value.stage ?? 'NEW' })),
  edit: z.strictObject(adminFields).partial().extend({ reason: text(500) })
    .refine(({ reason, ...fields }) => Object.values(fields).some(value => value !== undefined))
    .transform(value => Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined))),
  adminList: z.strictObject({ ...leadFilters, executive_id: id.optional() }),
  mobileList: z.strictObject(leadFilters),
  visit: z.strictObject({ lead_id: id, duty_id: id, event_id: z.uuidv4().transform(value => value.toLowerCase()),
    checkin_at: date, remarks: text(2000), outcome: text(120).optional(), visit_status: visitStatusField.optional(),
    application_ref: z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/).optional() })
    .refine(value => Boolean(value.visit_status || value.outcome))
    .refine(value => !value.visit_status || !value.outcome || value.visit_status === visitStatus(value.outcome))
    .transform(value => {
      const status = value.visit_status ?? visitStatus(value.outcome);
      return { ...value, outcome: status ?? value.outcome, ...(status && { visit_status: status }) };
    }).refine(value => !value.application_ref || value.visit_status === 'ONBORDIN_COMPLETE', {
      path: ['application_ref'],
    }),
  visitStatus,
  correction: z.strictObject({ reason: text(500), remarks: text(2000), outcome: text(120).optional() }),
  createFollowup: z.strictObject({ lead_id: id, due_at: date }),
  closeFollowup: z.strictObject({ status: z.enum(['COMPLETED', 'CANCELLED']) }),
  mobileCalendar: z.strictObject(calendar).refine(validCalendar),
  adminCalendar: z.strictObject({ ...calendar, owner_id: id.optional() }).refine(validCalendar),
  duplicateReview: z.strictObject({ related_lead_id: id,
    decision: z.enum(['CONFIRMED_DUPLICATE', 'DISTINCT']), reason: text(500) }),
};
