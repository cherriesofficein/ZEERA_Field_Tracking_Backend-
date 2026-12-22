'use strict';

const router = require('express').Router();
const { getHealth } = require('../controllers/health.controller');
const { sendError } = require('../middlewares/error.middleware');

const allowedMethods = 'GET, HEAD, OPTIONS';

router.route('/health')
  .get(getHealth)
  .options((req, res) => res.set('Allow', allowedMethods).status(204).end())
  .all((req, res) => {
    res.set('Allow', allowedMethods);
    return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
  });

module.exports = router;
