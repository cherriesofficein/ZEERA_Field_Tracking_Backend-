'use strict';
const router = require('express').Router();
const { z } = require('zod');
const { requireAdmin } = require('../middlewares/admin.middleware');
const admin = require('../services/admin.service');
const cards = require('../services/card.service');
const { ApiError } = require('../utils/api-error');
const status = z.enum(['pending','approved','correction_required','rejected']);
const id = z.string().regex(/^[a-f0-9]{24}$/i);

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400,'INVALID_INPUT','Invalid request parameters.');
  return result.data;
}

function success(res, data) {
  return res.json({ success: true, data, requestId: res.locals.requestId });
}

router.use(requireAdmin);
router.use(require('./tracking.routes').admin);
router.use(require('./territory.routes').admin);
router.use(require('./leads.routes').admin);
router.use(require('./onboarding.routes').admin);
router.get('/registrations', async (req,res) => {
  const query = parse(z.strictObject({status:status.optional(),page:z.coerce.number().int().min(1).max(100000).default(1),limit:z.coerce.number().int().min(1).max(100).default(20)}), req.query);
  return success(res, await admin.list(query));
});

router.get('/registrations/:id', async (req,res) => success(res, await admin.detail(parse(id,req.params.id))));
router.get('/registrations/:id/selfie', async (req,res) => {
  const photo = await cards.registrationSelfie(req.app.locals.auth, parse(id,req.params.id));
  res.set('Cache-Control', 'private, no-store').type('jpeg').send(photo);
});

router.post('/registrations/:id/approve', async (req,res) => success(res, await admin.approve(parse(id,req.params.id))));
router.post('/registrations/:id/reject', async (req,res) => {
  const body = parse(z.strictObject({reason:z.string().trim().min(1).max(500)}),req.body);
  return success(res, await admin.decide(parse(id,req.params.id),'rejected',body.reason));
});

router.post('/registrations/:id/correction', async (req,res) => {
  const body = parse(z.strictObject({reason:z.string().trim().min(1).max(500),fields:z.array(z.enum(['full_name','mobile_number','email','selfie'])).min(1).max(4)}),req.body);
  return success(res, await admin.decide(parse(id,req.params.id),'correction_required',body.reason,[...new Set(body.fields)]));
});

router.get('/executives/:id/card', async (req,res) => {
  const executiveId = parse(z.string().regex(/^ZFE\d{6,}$/),req.params.id);
  const pdf = await cards.createCard(req.app.locals.auth,executiveId);
  res.set('Cache-Control', 'private, no-store').type('pdf').attachment(executiveId+'.pdf').send(pdf);
});

router.get('/executives/:id/card/qr', async (req,res) => {
  const executiveId = parse(z.string().regex(/^ZFE\d{6,}$/),req.params.id);
  const png = await cards.createCardQr(executiveId);
  res.set('Cache-Control', 'private, no-store').type('png').send(png);
});

module.exports = router;
