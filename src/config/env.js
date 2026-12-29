'use strict';

const path = require('node:path');
const { z } = require('zod');

const origin = z.string().trim().refine(value => {
  const url = URL.parse(value);
  return url && ['http:', 'https:'].includes(url.protocol) && url.origin === value;
});

const signingKey = z.union([z.literal(''), z.string().regex(/^[0-9a-f]{64,128}$/)]).default('');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.string()
    .regex(/^[1-9]\d{0,4}$/)
    .transform(Number)
    .pipe(z.int().max(65535))
    .default(3000),
  HOST: z.enum(['127.0.0.1', '0.0.0.0']).optional(),
  ALLOW_SHARED_TERRITORIES: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  CORS_ORIGINS: z.string().trim().default('')
    .transform(value => value ? value.split(',') : [])
    .pipe(z.array(origin)),
  // Accept a host list or SRV address. The driver validates the host and connection options.
  MONGODB_URI: z.string()
    .regex(/^mongodb(?:\+srv)?:\/\/[^/?#\s]+(?:\/(?:zeera_field)?)?(?:\?[^#\s]*)?$/),
  JWT_ACCESS_SECRET: z.string().default(''),
  JWT_REFRESH_SECRET: z.string().default(''),
  ALLOW_EMPLOYEE_REGISTRATION: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  CLOUDINARY_CLOUD_NAME: z.string().default(''),
  CLOUDINARY_API_KEY: z.string().default(''),
  CLOUDINARY_API_SECRET: z.string().default(''),
  TWOFACTOR_API_KEY: z.string().trim().max(256).default(''),
  TWOFACTOR_TEMPLATE: z.string().trim().default(''),
  FACE_SERVICE_URL: z.string().trim().default('').refine(value => {
    if (!value) return true;
    const url = URL.parse(value);
    return Boolean(url && !url.username && !url.password && !url.search && !url.hash &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1','localhost'].includes(url.hostname))) &&
      (url.pathname === '/' || url.pathname === ''));
  }).transform(value => value.replace(/\/$/, '')),
  FACE_SERVICE_KEY: signingKey,
  REGISTRATION_SECRET: signingKey,
  GOOGLE_GEOCODING_API_KEY: z.string().trim().default(''),
  LOCATION_STALE_SECONDS: z.coerce.number().int().min(30).max(3600).default(120),
  ADMIN_API_KEY: z.string().trim().default(''),
  PARTNER_LOOKUP_URL: z.string().trim().default(''),
  PARTNER_LOOKUP_TOKEN: z.string().trim().default(''),
  PARTNER_WEBHOOK_SECRET: signingKey,
}).superRefine((config, ctx) => {
  const keys = ['TWOFACTOR_API_KEY', 'REGISTRATION_SECRET', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'];
  for (const key of keys) {
    if (config.NODE_ENV === 'production' && !config[key]) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'Required for production.' });
    }
  }
  if (config.JWT_ACCESS_SECRET && config.JWT_ACCESS_SECRET === config.JWT_REFRESH_SECRET) {
    ctx.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'Use independent keys.' });
  }
});

function loadConfig() {
  try {
    process.loadEnvFile(path.resolve(__dirname, '../../.env'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Cannot read the environment file.');
  }

  const result = schema.safeParse(process.env);
  if (!result.success) {
    // Validation details can include the connection string. Report field names only.
    const keys = result.error.issues.map(issue => issue.path[0]);
    throw new Error('Missing or invalid configuration for ' + [...new Set(keys)].join(', '));
  }
  const config = result.data;
  // A malformed optional admin credential must never grant admin access or
  // prevent the public registration service from starting.
  if (!/^[0-9a-f]{64,128}$/.test(config.ADMIN_API_KEY)) {
    console.warn(JSON.stringify({ event: 'admin_integration_disabled', reason: 'missing_or_invalid_admin_api_key' }));
    config.ADMIN_API_KEY = '';
  }
  return { ...config, HOST: process.env.RENDER === 'true' ? '0.0.0.0' : config.HOST ?? '127.0.0.1' };
}

module.exports = { loadConfig };








