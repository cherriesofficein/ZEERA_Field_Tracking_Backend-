'use strict';

const { Router } = require('express');
const multer = require('multer');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const leads = require('../services/leads.service');
const images = require('../services/lead-image.service');
const rules = require('../validators/leads.validator');
const { ApiError } = require('../utils/api-error');
const { parse } = rules;

const admin = Router();
const mobile = Router();

function send(res, data, status = 200) {
  return res.status(status).json({ success: true, data, requestId: res.locals.requestId });
}

const leadId = req => parse(rules.id, req.params.id);
const executive = req => req.auth.employee._id;
const imageForm = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: images.maxBytes, files: 1, fields: 0, parts: 2 },
}).single('image');

function readImageForm(req, res, next) {
  imageForm(req, res, error => {
    if (!error) return next();
    next(new ApiError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'INVALID_IMAGE',
      'Send one JPEG or PNG in the image field, up to 5 MB.'));
  });
}

function imageRoutes(router, guards, owner) {
  router.post('/leads/:id/image', ...guards, readImageForm, async (req, res) =>
    send(res, await images.upload(req.app.locals.auth, leadId(req), owner(req), req.file), 201));
  router.get('/leads/:id/image', ...guards, async (req, res) => {
    const image = await images.download(req.app.locals.auth, leadId(req), owner(req));
    res.set('Cache-Control', 'private, no-store').type('jpeg').send(image);
  });
}

admin.get('/leads', async (req, res) => send(res, await leads.list(parse(rules.adminList, req.query))));
admin.post('/leads', async (req, res) => send(res, await leads.create(parse(rules.adminCreate, req.body)), 201));
admin.patch('/leads/:id', async (req, res) =>
  send(res, await leads.edit(leadId(req), parse(rules.edit, req.body))));
admin.get('/leads/:id/visits', async (req, res) =>
  send(res, await leads.visits(leadId(req), parse(rules.cursor, req.query))));
admin.post('/leads/:id/visits/:visitId/corrections', async (req, res) =>
  send(res, await leads.correctVisit(leadId(req), parse(rules.id, req.params.visitId), parse(rules.correction, req.body)), 201));
admin.get('/leads/:id/duplicates', async (req, res) =>
  send(res, await leads.duplicates(leadId(req), parse(rules.cursor, req.query))));
admin.post('/leads/:id/duplicate-review', async (req, res) =>
  send(res, await leads.reviewDuplicate(leadId(req), parse(rules.duplicateReview, req.body)), 201));
admin.get('/followups', async (req, res) => send(res, await leads.followups(parse(rules.adminCalendar, req.query))));
admin.patch('/followups/:id', async (req, res) =>
  send(res, await leads.closeFollowup(leadId(req), parse(rules.closeFollowup, req.body).status)));

const executiveOnly = [authenticate, authorize('EXECUTIVE')];
imageRoutes(admin, [], () => undefined);
imageRoutes(mobile, executiveOnly, executive);
mobile.get('/leads', executiveOnly, async (req, res) =>
  send(res, await leads.list(parse(rules.mobileList, req.query), executive(req))));
mobile.post('/leads', executiveOnly, async (req, res) =>
  send(res, await leads.create(parse(rules.mobileCreate, req.body), executive(req)), 201));
mobile.get('/leads/:id/visits', executiveOnly, async (req, res) =>
  send(res, await leads.visits(leadId(req), parse(rules.cursor, req.query), executive(req))));
mobile.post('/visits', executiveOnly, async (req, res) => {
  const result = await leads.visit(executive(req), parse(rules.visit, req.body), req.app.locals.partner);
  return send(res, result, result.replayed ? 200 : 201);
});
mobile.post('/followups', executiveOnly, async (req, res) =>
  send(res, await leads.createFollowup(executive(req), parse(rules.createFollowup, req.body)), 201));
mobile.get('/followups', executiveOnly, async (req, res) =>
  send(res, await leads.followups(parse(rules.mobileCalendar, req.query), executive(req))));
mobile.patch('/followups/:id', executiveOnly, async (req, res) =>
  send(res, await leads.closeFollowup(leadId(req), parse(rules.closeFollowup, req.body).status, executive(req))));

module.exports = { admin, mobile };
