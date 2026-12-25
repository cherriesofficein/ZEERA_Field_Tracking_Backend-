'use strict';

const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const { z } = require('zod');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const { ApiError } = require('../utils/api-error');
const duty = require('../services/duty.service');

const location = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy_m: z.number().positive(),
  captured_at: z.iso.datetime({ offset: true }).transform(value => new Date(value)),
});

const limit = rateLimit({
  windowMs: 60_000, limit: 12,
  keyGenerator: req => String(req.auth.employee._id),
  standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Wait before checking your location again.')),
});

function sample(req) {
  const result = location.safeParse(req.body);
  if (!result.success) throw new ApiError(400, 'INVALID_INPUT', 'Send latitude, longitude, positive accuracy_m and captured_at with a timezone.');
  return result.data;
}

router.use(authenticate, authorize('EXECUTIVE'), limit);
router.post('/eligibility', async (req, res) => {
  const data = await duty.check(req.auth.employee._id, sample(req), req.app.locals.geocoderKey);
  res.json({ success: true, data, requestId: res.locals.requestId });
});
router.post('/start', async (req, res) => {
  const key = z.uuidv4().safeParse(req.get('Idempotency-Key'));
  if (!key.success) throw new ApiError(400, 'INVALID_INPUT', 'Send a UUID v4 Idempotency-Key.');
  const data = await duty.start(req.auth.employee._id, sample(req), key.data.toLowerCase(), req.app.locals.geocoderKey);
  res.status(201).json({ success: true, data, requestId: res.locals.requestId });
});

router.post('/:id/stop', require('./tracking.routes').stopDuty);

module.exports = router;
