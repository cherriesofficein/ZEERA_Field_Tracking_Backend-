'use strict';

const { Router } = require('express');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const leads = require('../services/leads.service');
const rules = require('../validators/leads.validator');
const { parse } = rules;

const admin = Router();
const mobile = Router();

function send(res, data, status = 200) {
  return res.status(status).json({ success: true, data, requestId: res.locals.requestId });
}

const leadId = req => parse(rules.id, req.params.id);
const executive = req => req.auth.employee._id;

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
mobile.get('/leads', executiveOnly, async (req, res) =>
  send(res, await leads.list(parse(rules.mobileList, req.query), executive(req))));
mobile.post('/leads', executiveOnly, async (req, res) =>
  send(res, await leads.create(parse(rules.mobileCreate, req.body), executive(req)), 201));
mobile.get('/leads/:id/visits', executiveOnly, async (req, res) =>
  send(res, await leads.visits(leadId(req), parse(rules.cursor, req.query), executive(req))));
mobile.post('/visits', executiveOnly, async (req, res) => {
  const result = await leads.visit(executive(req), parse(rules.visit, req.body));
  return send(res, result, result.replayed ? 200 : 201);
});
mobile.post('/followups', executiveOnly, async (req, res) =>
  send(res, await leads.createFollowup(executive(req), parse(rules.createFollowup, req.body)), 201));
mobile.get('/followups', executiveOnly, async (req, res) =>
  send(res, await leads.followups(parse(rules.mobileCalendar, req.query), executive(req))));
mobile.patch('/followups/:id', executiveOnly, async (req, res) =>
  send(res, await leads.closeFollowup(leadId(req), parse(rules.closeFollowup, req.body).status, executive(req))));

module.exports = { admin, mobile };
