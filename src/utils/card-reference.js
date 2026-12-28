'use strict';

const referencePattern = /^[a-f0-9]{64}$/i;
const detailFields = ['full_name', 'executive_id', 'phone_number', 'designation'];

function cardDetails(employee) {
  return {
    full_name: employee.fullName,
    executive_id: employee.employeeId,
    phone_number: employee.mobile,
    designation: 'Field Executive',
  };
}

function parseCardReference(scanned) {
  const value = scanned.trim();
  if (referencePattern.test(value)) return { reference: value.toLowerCase() };
  if (!value.startsWith('{') || value.length > 2048) return null;

  try {
    const payload = JSON.parse(value);
    const reference = Object.hasOwn(payload, 'card_reference') && payload.card_reference;
    if (typeof reference !== 'string' || !referencePattern.test(reference) ||
        !detailFields.every(field => Object.hasOwn(payload, field) &&
          typeof payload[field] === 'string' && payload[field].trim())) return null;
    const details = Object.fromEntries(detailFields.map(field => [field, payload[field]]));
    return { reference: reference.toLowerCase(), details };
  } catch {
    return null;
  }
}

function matchesCardDetails(employee, details) {
  return Object.entries(cardDetails(employee)).every(([field, value]) => details[field] === value);
}

module.exports = { parseCardReference, cardDetails, matchesCardDetails };
