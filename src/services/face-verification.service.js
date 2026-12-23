'use strict';

const cloudinary = require('cloudinary').v2;
const { ApiError } = require('../utils/api-error');

function unavailable() {
  return new ApiError(503, 'VERIFICATION_UNAVAILABLE', 'Face verification is temporarily unavailable.');
}

function configured(config) {
  return Boolean(config.FACE_SERVICE_URL && config.FACE_SERVICE_KEY &&
    config.CLOUDINARY_CLOUD_NAME && config.CLOUDINARY_API_KEY && config.CLOUDINARY_API_SECRET &&
    config.JWT_ACCESS_SECRET && config.JWT_REFRESH_SECRET);
}

async function readiness(config) {
  if (!configured(config)) return 'not_configured';
  try {
    const response = await fetch(config.FACE_SERVICE_URL + '/ready', {
      headers: { Authorization: 'Bearer ' + config.FACE_SERVICE_KEY },
      signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    if (response.status === 401) return 'credentials_rejected';
    if (!response.ok) return 'not_ready';
    const data = await response.json();
    return data.status === 'ok' ? 'ready' : 'not_ready';
  } catch {
    return 'not_ready';
  }
}

async function verifyFace(config, asset, selfie, requestId) {
  if (!configured(config)) throw unavailable();
  let stage = 'reference_download';
  let upstreamStatus;
  try {
    const url = cloudinary.url(asset, {
      cloud_name: config.CLOUDINARY_CLOUD_NAME,
      api_key: config.CLOUDINARY_API_KEY,
      api_secret: config.CLOUDINARY_API_SECRET,
      type: 'authenticated', resource_type: 'image', secure: true, sign_url: true,
      format: 'jpg',
      transformation: [{ width: 1600, height: 1600, crop: 'limit', quality: 90 }],
    });
    const reference = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'error' });
    upstreamStatus = reference.status;
    if (!reference.ok || !reference.headers.get('content-type')?.startsWith('image/')) throw unavailable();
    const chunks = [];
    let size = 0;
    for await (const chunk of reference.body) {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) throw unavailable();
      chunks.push(Buffer.from(chunk));
    }
    if (!size) throw unavailable();
    const form = new FormData();
    form.append('reference', new Blob([Buffer.concat(chunks)], { type: 'image/jpeg' }), 'reference.jpg');
    form.append('selfie', new Blob([selfie]), 'capture');
    stage = 'python_verification';
    upstreamStatus = undefined;
    const response = await fetch(config.FACE_SERVICE_URL + '/verify', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + config.FACE_SERVICE_KEY, 'X-Request-ID': requestId },
      body: form, signal: AbortSignal.timeout(60000), redirect: 'error',
    });
    upstreamStatus = response.status;
    if (!response.ok) throw unavailable();
    stage = 'verification_response';
    const result = await response.json();
    if (result.verified === false) throw new ApiError(401, 'FACE_VERIFICATION_FAILED', 'Face or liveness verification failed. Scan your card and try again.');
    if (result.verified !== true || !/^[a-f0-9]{64}$/.test(result.capture_digest ?? '')) throw unavailable();
    return result.capture_digest;
  } catch (error) {
    console.warn(JSON.stringify({ event: 'face_verification_failed', requestId, stage, upstreamStatus, type: error.name }));
    if (error instanceof ApiError) throw error;
    throw unavailable();
  }
}
module.exports = { configured, readiness, verifyFace };


