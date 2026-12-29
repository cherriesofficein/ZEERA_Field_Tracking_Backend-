'use strict';

const { randomUUID } = require('node:crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { sendError, notFound, handleError } = require('./middlewares/error.middleware');
const routes = require('./routes');

function requestLogger(req, res, next) {
  const started = performance.now();
  const requestId = randomUUID();
  res.locals.requestId = requestId;
  res.set('X-Request-ID', requestId);
  res.set('Cache-Control', 'no-store');

  res.once('close', () => {
    // Only use the registered route pattern. Raw paths and queries can contain secrets.
    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      requestId,
      method: req.method,
      route: req.route?.path ?? null,
      status: res.writableFinished ? res.statusCode : null,
      durationMs: Math.round(performance.now() - started),
    }));
  });
  next();
}

function createApp(config) {
  const { TRUST_PROXY, CORS_ORIGINS = [] } = config;
  const app = express();
  app.locals.partner = Object.freeze({
    PARTNER_LOOKUP_URL: config.PARTNER_LOOKUP_URL,
    PARTNER_LOOKUP_TOKEN: config.PARTNER_LOOKUP_TOKEN,
    PARTNER_WEBHOOK_SECRET: config.PARTNER_WEBHOOK_SECRET,
  });
  app.locals.locationStaleSeconds = config.LOCATION_STALE_SECONDS ?? 120;
  app.locals.geocoderKey = config.GOOGLE_GEOCODING_API_KEY;
  app.locals.allowSharedTerritories = config.ALLOW_SHARED_TERRITORIES === true;
  app.locals.auth = Object.freeze({
    JWT_ACCESS_SECRET: config.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: config.JWT_REFRESH_SECRET,
    TWOFACTOR_API_KEY: config.TWOFACTOR_API_KEY,
    TWOFACTOR_TEMPLATE: config.TWOFACTOR_TEMPLATE,
    ADMIN_API_KEY: config.ADMIN_API_KEY,
    FACE_SERVICE_URL: config.FACE_SERVICE_URL,
    FACE_SERVICE_KEY: config.FACE_SERVICE_KEY,
    REGISTRATION_SECRET: config.REGISTRATION_SECRET,
    CLOUDINARY_CLOUD_NAME: config.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: config.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: config.CLOUDINARY_API_SECRET,
  });
  app.disable('x-powered-by');
  app.disable('etag');
  if (TRUST_PROXY) app.set('trust proxy', 'loopback');

  app.use(requestLogger);
  app.use(helmet());
  app.use(cors({
    origin: CORS_ORIGINS,
    methods: ['GET', 'HEAD', 'POST', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    exposedHeaders: ['X-Request-ID', 'Retry-After'],
    preflightContinue: true,
  }));
  app.use(rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // Library validation errors may contain a forwarded client address.
    logger: {
      warn: () => console.warn(JSON.stringify({ event: 'rate_limit_warning' })),
      error: () => console.error(JSON.stringify({ event: 'rate_limit_error' })),
    },
    handler: (req, res) => sendError(res, 429, 'RATE_LIMITED', 'Too many requests.'),
  }));
  app.use('/api/v1/integrations/partner', require('./routes/onboarding.routes').integration);

  app.use(express.json({ limit: '64kb', strict: true, inflate: false }));

  app.use('/api/v1', routes);
  
  app.use(notFound);
  app.use(handleError);
  return app;
}

module.exports = { createApp };




