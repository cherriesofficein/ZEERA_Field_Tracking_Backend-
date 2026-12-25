'use strict';

const mongoose = require('mongoose');
const Duty = require('../models/duty.model');
const Territory = require('../models/territory.model');
const { currentAssignments, requireDutyAssignment } = require('./territory.service');
const { reverseGeocode } = require('./pin-geocoder.service');
const { ApiError } = require('../utils/api-error');

const maxAgeMs = 60_000;
const futureSkewMs = 5000;
const locationReason = (location, now) => {
  const age = now - location.captured_at;
  if (age >= maxAgeMs || age < -futureSkewMs) return 'LOCATION_TOO_OLD';
  if (location.accuracy_m > 100) return 'LOCATION_INACCURATE';
  return null;
};

function decision(reason, pin, assignments, expiresAt = null) {
  return {
    eligible: reason === null, detected_pin: pin, reason,
    assigned_pins: [...new Set(assignments.map(row => row.territory.pin))].sort(),
    expires_at: expiresAt,
  };
}

async function check(executiveId, location, key) {
  let assignments = await currentAssignments(executiveId);
  if (!assignments.length) return decision('NO_ACTIVE_ASSIGNMENT', null, assignments);
  const invalid = locationReason(location, new Date());
  if (invalid) return decision(invalid, null, assignments);
  const pin = await reverseGeocode(location, key);
  const now = new Date();
  assignments = await currentAssignments(executiveId, now);
  if (!assignments.length) return decision('NO_ACTIVE_ASSIGNMENT', pin, assignments);
  const stale = locationReason(location, now);
  if (stale) return decision(stale, pin, assignments);
  if (!pin) return decision('PIN_UNRESOLVED', null, assignments);
  const assignment = assignments.find(row => row.territory.pin === pin);
  if (!assignment) return decision('PIN_MISMATCH', pin, assignments);
  const expiresAt = new Date(Math.min(
    location.captured_at.getTime() + maxAgeMs, now.getTime() + maxAgeMs,
    assignment.valid_to?.getTime() ?? Infinity,
  ));
  return decision(null, pin, assignments, expiresAt);
}

function reject(reason) {
  throw new ApiError(403, reason, 'Current location does not authorize duty. Check your location and assignment again.');
}

function receipt(duty) {
  return {
    _id: duty._id, executive_id: duty.executive_id, assignment_id: duty.assignment_id,
    territory_id: duty.territory_id, pin: duty.pin, started_at: duty.started_at, status: duty.status, ...(duty.ended_at ? { ended_at: duty.ended_at } : {}),
  };
}

async function start(executiveId, location, idempotencyKey, geocoderKey) {
  const filter = { executive_id: executiveId, start_key: idempotencyKey };
  const existing = await Duty.findOne(filter).lean();
  if (existing) return receipt(existing);

  const eligibility = await check(executiveId, location, geocoderKey);
  if (!eligibility.eligible) reject(eligibility.reason);
  try {
    return await mongoose.connection.transaction(async session => {
      const previous = await Duty.findOne(filter).session(session).lean();
      if (previous) return receipt(previous);

      // Assignment creation, assignment ending and territory edits write the same
      // territory document, so any concurrent change forces a transaction retry.
      const territory = await Territory.findOneAndUpdate(
        { pin: eligibility.detected_pin, active: true },
        { $inc: { assignment_revision: 1 } },
        { session, timestamps: false, projection: { _id: 1 } },
      ).lean();
      if (!territory) reject('TERRITORY_NOT_ASSIGNED');
      let now = new Date();
      const assignment = await requireDutyAssignment(executiveId, territory._id, now, session);
      now = new Date();
      const invalid = locationReason(location, now);
      if (invalid) reject(invalid);
      if (assignment.valid_to && assignment.valid_to <= now) reject('TERRITORY_NOT_ASSIGNED');
      const [duty] = await Duty.create([{
        ...filter, assignment_id: assignment._id, territory_id: territory._id,
        pin: eligibility.detected_pin, started_at: now,
      }], { session });
      return receipt(duty);
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const replay = await Duty.findOne(filter).lean();
    if (replay) return receipt(replay);
    throw new ApiError(409, 'DUTY_ALREADY_ACTIVE', 'You already have an active duty.');
  }
}

module.exports = { check, start };
