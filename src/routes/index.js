'use strict';

const router = require('express').Router();
const healthRoutes = require('./health.routes');
const authRoutes = require('./auth.routes');

router.use(healthRoutes);
router.use('/auth', authRoutes);
router.use('/admin', require('./admin.routes'));

router.use('/mobile', require('./territory.routes').mobile);
router.use('/mobile', require('./leads.routes').mobile);
router.use('/mobile', require('./onboarding.routes').mobile);

router.use('/mobile/duty', require('./duty.routes'));

router.use('/mobile/locations', require('./tracking.routes').mobile);

module.exports = router;

