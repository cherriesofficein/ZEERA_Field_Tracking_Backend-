'use strict';

const referencePattern = /^[a-f0-9]{64}$/i;

function parseCardReference(scanned) {
  const value = scanned.trim();
  if (referencePattern.test(value)) return value.toLowerCase();
  if (!value.startsWith('{') || value.length > 2048) return null;

  try {
    const payload = JSON.parse(value);
    const reference = Object.hasOwn(payload, 'card_reference') && payload.card_reference;
    return typeof reference === 'string' && referencePattern.test(reference)
      ? reference.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

module.exports = { parseCardReference };
