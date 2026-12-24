'use strict';

const { Router } = require('express');
const { z } = require('zod');
const Territory = require('../models/territory.model');
const Assignment = require('../models/territory-assignment.model');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const { ApiError } = require('../utils/api-error');
const service = require('../services/territory.service');

const admin = Router();
const mobile = Router();
const id = z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase());
const pin = z.string().regex(/^[1-9][0-9]{5}$/);
const text = z.string().trim().min(1).max(120);
const timestamp = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const point = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const ring = z.array(point).min(4).max(1000).refine(points =>
  points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1] &&
  new Set(points.slice(0, -1).map(pair => pair.join(','))).size >= 3);
const boundary = z.strictObject({ type: z.literal('Polygon'), coordinates: z.array(ring).min(1).max(10) });
const pagination = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400, 'INVALID_INPUT', 'Check the request fields and effective dates.');
  return result.data;
}
function send(res, data, status = 200) {
  res.status(status).json({ success: true, data, requestId: res.locals.requestId });
}

admin.get('/territories', async (req, res) => {
  const query = parse(z.strictObject({
    ...pagination, pin: z.string().regex(/^[1-9][0-9]{0,5}$/).optional(), active: z.enum(['true', 'false']).optional(),
  }), req.query);
  const filter = {};
  if (query.pin) filter.pin = new RegExp('^' + query.pin);
  if (query.active !== undefined) filter.active = query.active === 'true';
  send(res, await service.list(Territory, filter, query, { pin: 1 }));
});

admin.post('/territories', async (req, res) => {
  const input = parse(z.strictObject({ pin, name: text, city: text, active: z.boolean().optional(), boundary: boundary.optional() }), req.body);
  const territory = (await service.createTerritory(input)).toObject();
  delete territory.assignment_revision;
  send(res, territory, 201);
});

admin.patch('/territories/:id', async (req, res) => {
  const input = parse(z.strictObject({
    name: text.optional(), city: text.optional(), active: z.boolean().optional(), boundary: boundary.nullable().optional(),
  }).refine(value => Object.keys(value).length > 0), req.body);
  send(res, await service.updateTerritory(parse(id, req.params.id), input));
});

admin.get('/assignments', async (req, res) => {
  const query = parse(z.strictObject({ ...pagination, territory_id: id.optional(), executive_id: id.optional() }), req.query);
  const filter = {};
  if (query.territory_id) filter.territory_id = query.territory_id;
  if (query.executive_id) filter.executive_id = query.executive_id;
  const data = await service.list(Assignment, filter, query, { valid_from: -1, _id: -1 });
  await Assignment.populate(data.items, [
    { path: 'executive_id', select: 'employeeId fullName status' },
    { path: 'territory_id', select: 'pin name city active' },
  ]);
  send(res, data);
});

admin.post('/assignments', async (req, res) => {
  const input = parse(z.strictObject({
    executive_id: z.string().regex(/^ZFE[0-9]{6,}$/),
    territory_ids: z.array(id).min(1).max(25).refine(ids => new Set(ids).size === ids.length),
    valid_from: timestamp,
    valid_to: timestamp.nullable().default(null),
    assigned_by: text,
  }).refine(value => !value.valid_to || value.valid_to > value.valid_from), req.body);
  send(res, await service.assign(input, req.app.locals.allowSharedTerritories), 201);
});

admin.post('/assignments/:id/end', async (req, res) => {
  send(res, await service.end(parse(id, req.params.id)));
});

mobile.get('/territories', authenticate, authorize('EXECUTIVE'), async (req, res) => {
  const assignments = await service.currentAssignments(req.auth.employee._id);
  send(res, { assignments, duty_available: assignments.length > 0 });
});

module.exports = { admin, mobile };
