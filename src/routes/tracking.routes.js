'use strict';

const { Router } = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const { ApiError } = require('../utils/api-error');
const tracking = require('../services/tracking.service');

const admin = Router();
const mobile = Router();
const id = z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase());
const instant = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const point = z.strictObject({
  event_id: z.uuidv4().transform(value => value.toLowerCase()),
  captured_at: instant,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy_m: z.number().positive().max(100),
});
const batch = z.strictObject({
  duty_id: id,
  points: z.array(point).min(1).max(50).refine(points =>
    new Set(points.map(row => row.event_id)).size === points.length),
});
const limit = (initial, max) => z.coerce.number().int().min(1).max(max).default(initial);
const liveQuery = z.strictObject({ executive_id: id.optional(), after: id.optional(), limit: limit(100, 250) });
const historyQuery = z.strictObject({
  executive_id: id.optional(), after: id.optional(), limit: limit(50, 100),
  from: instant.optional(), to: instant.optional(),
}).refine(value => !value.from || !value.to || value.from < value.to);
const routeQuery = z.strictObject({
  from: instant.optional(), to: instant.optional(), after: id.optional(), limit: limit(250, 500),
}).refine(value => !value.from || !value.to || value.from < value.to);

function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400, 'INVALID_INPUT', 'Check request fields, timestamps, and GPS accuracy (up to 100 metres).');
  return result.data;
}

function send(res, data) {
  res.json({ success: true, data, requestId: res.locals.requestId });
}

mobile.post('/batch', authenticate, authorize('EXECUTIVE'), rateLimit({
  windowMs: 60_000, limit: 20, keyGenerator: req => String(req.auth.employee._id),
  standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Wait before uploading another location batch.')),
}), async (req, res) => {
  send(res, await tracking.append(req.auth.employee._id, parse(batch, req.body)));
});

async function stopDuty(req, res) {
  const body = parse(z.strictObject({ ended_at: instant.optional() }), req.body ?? {});
  send(res, await tracking.stop(req.auth.employee._id, parse(id, req.params.id), body.ended_at));
}

admin.get('/duty', async (req, res) => {
  send(res, await tracking.history(parse(historyQuery, req.query)));
});
admin.get('/duty/:id/route', async (req, res) => {
  send(res, await tracking.route(parse(id, req.params.id), parse(routeQuery, req.query)));
});
admin.get('/locations/live', async (req, res) => {
  send(res, await tracking.live(parse(liveQuery, req.query), req.app.locals.locationStaleSeconds));
});

let streams = 0;
admin.get('/locations/events', async (req, res) => {
  const query = parse(liveQuery, req.query);
  if (streams >= 10) throw new ApiError(503, 'LOCATION_STREAM_BUSY', 'Try reconnecting shortly.');
  streams++;
  let timer;
  const deadline = setTimeout(() => res.end(), 5 * 60_000);
  res.once('close', () => {
    streams--;
    clearTimeout(timer);
    clearTimeout(deadline);
  });

  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();

  // Snapshot replacement delivers removals, age changes and updates across instances.
  async function publish() {
    if (res.destroyed || res.writableEnded) return;
    try {
      const snapshot = await tracking.live(query, req.app.locals.locationStaleSeconds);
      if (res.destroyed || res.writableEnded) return;
      if (!res.write('event: locations\ndata: ' + JSON.stringify(snapshot) + '\n\n')) {
        res.end();
        return;
      }
    } catch {
      if (!res.destroyed && !res.writableEnded) res.end();
      return;
    }
    timer = setTimeout(publish, 10_000);
  }
  await publish();
});

module.exports = { admin, mobile, stopDuty };
