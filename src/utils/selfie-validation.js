'use strict';

const { ApiError } = require('./api-error');

function validateEnrollmentPhoto(result) {
  function reject(reason, message, status = 422) {
    console.warn(JSON.stringify({ event: 'selfie_validation_failed', reason }));
    throw new ApiError(status, status === 422 ? 'SELFIE_QUALITY' : 'SELFIE_ANALYSIS_UNAVAILABLE', message);
  }
  if (result.type !== 'authenticated') {
    reject('storage_type', 'Private selfie storage is unavailable.', 503);
  }
  if (!Array.isArray(result.faces)) {
    reject('face_analysis_missing', 'Face analysis is temporarily unavailable.', 503);
  }
  if (result.faces.length !== 1) {
    reject('face_count', 'Show exactly one visible face in the selfie.');
  }
  if (!Number.isFinite(result.width) || !Number.isFinite(result.height)) {
    reject('dimensions_missing', 'Image analysis is temporarily unavailable.', 503);
  }
  if (result.width < 320 || result.height < 320) {
    reject('image_resolution', 'Use a photo with at least 320 by 320 pixels.');
  }
  const face = result.faces[0];
  if (!Array.isArray(face) || !Number.isFinite(face[2]) || !Number.isFinite(face[3])) {
    reject('face_dimensions_missing', 'Face analysis is temporarily unavailable.', 503);
  }
  if (face[2] < 100 || face[3] < 100) {
    reject('face_size', 'Move closer and centre your entire face in the frame.');
  }
  const focus = typeof result.quality_analysis === 'number'
    ? result.quality_analysis
    : result.quality_analysis?.focus;
  if (!Number.isFinite(focus) || focus < 0 || focus > 1) {
    reject('focus_analysis_missing', 'Photo quality analysis is temporarily unavailable.', 503);
  }
  if (focus < 0.5) {
    reject('focus', 'Hold the camera steady and retake the selfie with light facing you.');
  }
}

module.exports = { validateEnrollmentPhoto };
