'use strict';

const { ApiError } = require('../utils/api-error');

function unavailable() {
  return new ApiError(503, 'OTP_UNAVAILABLE', 'SMS verification is temporarily unavailable.');
}

async function request(config, segments) {
  if (!config.TWOFACTOR_API_KEY) throw unavailable();
  const path = [config.TWOFACTOR_API_KEY, 'SMS', ...segments].map(encodeURIComponent).join('/');
  // 2Factor V1 requires secrets in the path. Never log fetch errors or follow redirects.
  try {
    const response = await fetch('https://2factor.in/API/V1/' + path, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json' },
    });
    const data = await response.json();
    if (data.Status !== 'Success' || !response.ok) {
      const details = typeof data.Details === 'string' ? data.Details : '';
      const reason = /template/i.test(details) ? 'template' :
        /balance|credit|fund/i.test(details) ? 'credits' :
        /api.?key|auth|unauthori/i.test(details) ? 'credentials' :
        /mismatch|not matched|expired/i.test(details) ? 'otp_rejected' : 'provider_rejected';
      console.warn(JSON.stringify({event:'twofactor_rejected',httpStatus:response.status,reason}));
    }
    if (!response.ok && response.status !== 400) throw unavailable();
    return { ok: response.ok, status: data.Status, details: data.Details };
  } catch (error) {
    console.warn(JSON.stringify({event:'twofactor_request_failed',type:error.name,code:error.cause?.code}));
    throw unavailable();
  }
}

async function sendSms(config, mobile) {
  const segments = [mobile.replace(/^\+/, ''), 'AUTOGEN'];
  if (config.TWOFACTOR_TEMPLATE) segments.push(config.TWOFACTOR_TEMPLATE);
  const result = await request(config, segments);
  if (!result.ok || result.status !== 'Success' || typeof result.details !== 'string' ||
      !/^[a-zA-Z0-9_-]{8,128}$/.test(result.details)) throw unavailable();
  return result.details;
}

async function verifySms(config, providerSession, otp) {
  const result = await request(config, ['VERIFY', providerSession, otp]);
  if (result.ok && result.status === 'Success' && result.details === 'OTP Matched') return true;
  if (/^(OTP Mismatch|OTP Expired|OTP Not Matched|Invalid OTP|Invalid Session ID|Session Expired)$/i
    .test(result.details)) return false;
  throw unavailable();
}

module.exports = { sendSms, verifySms };


