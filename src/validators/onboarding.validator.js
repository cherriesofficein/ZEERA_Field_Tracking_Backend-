'use strict';

const { z } = require('zod');
const { ApiError } = require('../utils/api-error');

const id = z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase());
const ref = z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/);
const reason = z.string().trim().min(1).max(500);
const status = z.enum(['SUBMITTED', 'CORRECTION_REQUIRED', 'REJECTED', 'APPROVED']);
const page = { after: id.optional(), limit: z.coerce.number().int().min(1).max(100).default(25) };
const month = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);

function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400, 'INVALID_INPUT', 'Check the onboarding request fields.');
  return result.data;
}

module.exports = {
  parse, id,
  page: z.strictObject(page),
  commissions: z.strictObject({ ...page, month: month.optional(), payment_after: id.optional() }),
  link: z.strictObject({ lead_id: id, application_ref: ref }),
  list: z.strictObject({ ...page, status: status.optional(), executive_id: id.optional() }),
  review: z.discriminatedUnion('decision', [
    z.strictObject({
      decision: z.literal('APPROVE'),
      claim_id: id,
      executive_name: z.string().trim().min(1).max(120).optional(),
      restaurant_name: z.string().trim().min(1).max(160).optional(),
      commission_month: month,
      commission_amount_paise: z.number().int().positive(),
      remarks: z.string().trim().max(500).optional(),
    }),
    z.strictObject({ decision: z.literal('CONFIRM_ATTRIBUTION'), claim_id: id, reason }),
    z.strictObject({ decision: z.literal('MARK_DISPUTED'), reason }),
    z.strictObject({ decision: z.literal('REQUEST_CORRECTION'), reason }),
    z.strictObject({ decision: z.literal('REJECT'), reason }),
  ]),
  event: z.strictObject({
    source_event_id: ref, partner_id: id, application_ref: ref,
    status: z.enum(['APPROVED', 'REJECTED']),
    occurred_at: z.iso.datetime({ offset: true }).transform(value => new Date(value)),
    reason: reason.optional(),
  }).refine(value => value.status !== 'REJECTED' || value.reason),
  lookup: z.object({
    application_ref: ref, partner_id: id,
    restaurant_phone: z.string().regex(/^\+[1-9]\d{7,14}$/).optional(),
  }),
};
