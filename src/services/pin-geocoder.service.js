'use strict';

const { ApiError } = require('../utils/api-error');

function unavailable() {
  return new ApiError(503, 'GEOCODER_UNAVAILABLE', 'Location verification is temporarily unavailable.');
}

function resolveIndianPin(results) {
  const pins = new Set();
  for (const result of results) {
    const components = result.address_components;
    if (!Array.isArray(components) || !components.some(component =>
      component.types?.includes('country') && component.short_name === 'IN')) continue;
    for (const component of components) {
      if (component.types?.includes('postal_code') && /^[1-9][0-9]{5}$/.test(component.long_name)) {
        pins.add(component.long_name);
      }
    }
  }
  return pins.size === 1 ? pins.values().next().value : null;
}

async function reverseGeocode(location, apiKey) {
  if (!apiKey) throw unavailable();
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('latlng', location.latitude + ',' + location.longitude);
  url.searchParams.set('key', apiKey);
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw unavailable();
    const data = await response.json();
    if (data.status === 'ZERO_RESULTS') return null;
    if (data.status !== 'OK' || !Array.isArray(data.results)) throw unavailable();
    return resolveIndianPin(data.results);
  } catch {
    // URL contains private coordinates and a provider credential.
    throw unavailable();
  }
}

module.exports = { reverseGeocode, resolveIndianPin };
