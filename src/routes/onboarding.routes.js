'use strict';

const { Router, raw } = require('express');
const { createHash, createHmac, timingSafeEqual } = require('node:crypto');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const { ApiError } = require('../utils/api-error');
const service = require('../services/onboarding.service');
const rules = require('../validators/onboarding.validator');
const { parse } = rules;

const admin = Router();
const mobile = Router();
const integration = Router();
const guards = [authenticate, authorize('EXECUTIVE')];

function send(res, data) {
  return res.json({ success: true, data, requestId: res.locals.requestId });
}

admin.get('/onboardings', async (req, res) => send(res, await service.list(parse(rules.list, req.query))));
admin.get('/onboardings/:id/claims', async (req, res) =>
  send(res, await service.claims(parse(rules.id, req.params.id), parse(rules.page, req.query))));
admin.get('/onboardings/:id/history', async (req, res) =>
  send(res, await service.history(parse(rules.id, req.params.id), parse(rules.page, req.query))));
admin.post('/onboardings/:id/review', async (req, res) =>
  send(res, await service.review(parse(rules.id, req.params.id), parse(rules.review, req.body))));

mobile.get('/onboardings', guards, async (req, res) =>
  send(res, await service.mobileList(req.auth.employee._id, parse(rules.page, req.query))));
mobile.get('/commissions', guards, async (req, res) =>
  send(res, await service.mobileCommissions(req.auth.employee._id, parse(rules.commissions, req.query))));
mobile.post('/onboardings/link', guards, async (req, res) =>
  send(res, await service.link(req.app.locals.partner, req.auth.employee._id, parse(rules.link, req.body))));

function verifySignature(req) {
  const key = req.app.locals.partner.PARTNER_WEBHOOK_SECRET;
  if (!key) throw new ApiError(503, 'PARTNER_UNAVAILABLE', 'Restaurant partner integration is temporarily unavailable.');
  const timestamp = req.get('x-partner-timestamp') ?? '';
  const signature = req.get('x-partner-signature') ?? '';
  const unauthorized = () => new ApiError(401, 'INVALID_SIGNATURE', 'Partner event authentication failed.');
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp) * 1000) > 300_000 ||
      !/^[a-f0-9]{64}$/i.test(signature)) throw unauthorized();
  const expected = createHmac('sha256', Buffer.from(key, 'hex')).update(timestamp + '.').update(req.body).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw unauthorized();
}

integration.post('/onboarding-events', raw({ type: 'application/json', limit: '16kb', inflate: false }), async (req, res) => {
  if (!Buffer.isBuffer(req.body)) throw new ApiError(415, 'INVALID_CONTENT_TYPE', 'Send application/json.');
  verifySignature(req);
  let decoded;
  try {
    decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(req.body));
  } catch {
    throw new ApiError(400, 'INVALID_INPUT', 'Malformed event JSON.');
  }
  const event = parse(rules.event, decoded);
  if (event.occurred_at.getTime() > Date.now() + 300_000) {
    throw new ApiError(400, 'INVALID_INPUT', 'Event time is in the future.');
  }
  const hash = createHash('sha256').update(req.body).digest('hex');
  return send(res, await service.receive(event, hash));
});

module.exports = { admin, mobile, integration };
