'use strict';

const mongoose = require('mongoose');
const Duty = require('../models/duty.model');
const LocationPoint = require('../models/location-point.model');
const LatestLocation = require('../models/latest-location.model');
const Employee = require('../models/employee.model');
const Visit = require('../models/visit.model');
const { ApiError } = require('../utils/api-error');

const missingDuty = () => new ApiError(404, 'DUTY_NOT_FOUND', 'Duty not found.');
const inactiveDuty = () => new ApiError(409, 'DUTY_NOT_ACTIVE', 'This duty has ended.');

async function append(executiveId, { duty_id, points }) {
  const receivedAt = new Date();
  const owner = { _id: duty_id, executive_id: executiveId };
  try {
    return await mongoose.connection.transaction(async session => {
      const duty = await Duty.findOne(owner).session(session).lean();
      if (!duty) throw missingDuty();

      const ids = points.map(point => point.event_id);
      const existing = await LocationPoint.find({ event_id: { $in: ids } })
        .select('event_id duty_id').session(session).lean();
      if (existing.some(row => String(row.duty_id) !== duty_id)) {
        throw new ApiError(409, 'LOCATION_EVENT_CONFLICT', 'A location event ID is already in use.');
      }
      const seen = new Set(existing.map(row => row.event_id));
      const incoming = points.filter(point => !seen.has(point.event_id));
      if (!incoming.length) return { accepted: 0, duplicates: existing.length };
      if (duty.status !== 'active') throw inactiveDuty();

      // This write shares the duty lock with stop, so a late stop and a batch
      // cannot leave points or a live marker beyond the effective stop time.
      const locked = await Duty.updateOne({ ...owner, status: 'active' },
        { $inc: { tracking_revision: 1 } }, { session, timestamps: false });
      if (!locked.matchedCount) throw inactiveDuty();

      if (incoming.some(point => point.captured_at < duty.started_at || point.captured_at > receivedAt)) {
        throw new ApiError(400, 'LOCATION_OUTSIDE_DUTY', 'New fixes must be captured during this duty and before upload.');
      }
      const rows = incoming.map(point => ({
        executive_id: executiveId, duty_id, event_id: point.event_id,
        captured_at: point.captured_at, received_at: receivedAt,
        location: { type: 'Point', coordinates: [point.longitude, point.latitude] },
        accuracy_m: point.accuracy_m,
      }));
      await LocationPoint.insertMany(rows, { session });

      const newest = rows.reduce((latest, row) => row.captured_at > latest.captured_at ? row : latest);
      const last = await LatestLocation.findOne({ executive_id: executiveId }).session(session).lean();
      if (!last || String(last.duty_id) !== duty_id || newest.captured_at > last.last_fix_at) {
        await LatestLocation.updateOne({ executive_id: executiveId }, {
          $set: {
            duty_id, last_fix_at: newest.captured_at, location: newest.location, accuracy_m: newest.accuracy_m,
          },
        }, { upsert: true, session });
      }
      return { accepted: rows.length, duplicates: existing.length };
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    throw new ApiError(409, 'LOCATION_EVENT_CONFLICT', 'A location event ID is already in use. Retry with the original event IDs.');
  }
}

async function stop(executiveId, dutyId, requestedEnd) {
  return mongoose.connection.transaction(async session => {
    const owner = { _id: dutyId, executive_id: executiveId };
    const duty = await Duty.findOne(owner).session(session).lean();
    if (!duty) throw missingDuty();
    const now = new Date();
    const stopAt = requestedEnd ?? (duty.ended_at || now);
    if (stopAt < duty.started_at || stopAt > now) {
      throw new ApiError(400, 'INVALID_STOP_TIME', 'The stop time must be within the duty interval.');
    }
    if (duty.ended_at && duty.ended_at <= stopAt) return stopReceipt(duty);

    await Duty.updateOne(owner, {
      $set: { status: 'ended', ended_at: stopAt }, $inc: { tracking_revision: 1 },
    }, { session });
    if (await Visit.exists({ duty_id: dutyId, checkin_at: { $gt: stopAt } }).session(session)) {
      throw new ApiError(409, 'STOP_BEFORE_VISIT', 'Choose a stop time at or after the latest recorded visit.');
    }
    await LocationPoint.deleteMany({ duty_id: dutyId, captured_at: { $gt: stopAt } }).session(session);
    await LatestLocation.deleteOne({ executive_id: executiveId, duty_id: dutyId }).session(session);
    return stopReceipt({ ...duty, ended_at: stopAt });
  });
}

function stopReceipt(duty) {
  return { _id: duty._id, status: 'ended', started_at: duty.started_at, ended_at: duty.ended_at };
}

async function live({ executive_id, limit, after }, staleSeconds) {
  const staleCutoff = Date.now() - staleSeconds * 1000;
  const filter = { status: 'active' };
  if (executive_id || after) filter.executive_id = {
    ...(executive_id ? { $eq: new mongoose.Types.ObjectId(executive_id) } : {}),
    ...(after ? { $gt: new mongoose.Types.ObjectId(after) } : {}),
  };
  const rows = await Duty.aggregate([
    { $match: filter },
    { $sort: { executive_id: 1 } },
    { $lookup: { from: Employee.collection.name, localField: 'executive_id', foreignField: '_id', as: 'employee' } },
    { $unwind: '$employee' },
    { $match: { 'employee.status': 'ACTIVE', 'employee.role': 'EXECUTIVE' } },
    { $limit: limit + 1 },
    { $lookup: { from: LatestLocation.collection.name, localField: '_id', foreignField: 'duty_id', as: 'fix' } },
    { $set: { fix: { $arrayElemAt: ['$fix', 0] } } },
    { $project: {
      _id: 0, duty_id: '$_id', executive_id: 1, employeeId: '$employee.employeeId',
      fullName: '$employee.fullName', pin: 1, last_fix_at: { $ifNull: ['$fix.last_fix_at', null] },
      location: { $ifNull: ['$fix.location', null] }, accuracy_m: { $ifNull: ['$fix.accuracy_m', null] },
    } },
  ]);
  const items = rows.slice(0, limit).map(row => ({
    ...row, status: !row.last_fix_at ? 'no_fix' : row.last_fix_at.getTime() <= staleCutoff ? 'stale' : 'online',
  }));
  return { items, next_after: rows.length > limit ? items.at(-1).executive_id : null };
}

async function history({ executive_id, from, to, after, limit }) {
  const filter = {};
  if (executive_id) filter.executive_id = executive_id;
  if (from || to) filter.started_at = { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) };
  if (after) {
    const cursor = await Duty.findOne({ ...filter, _id: after }).select('started_at').lean();
    if (!cursor) throw new ApiError(400, 'INVALID_DUTY_CURSOR', 'Reload duty history from its first page.');
    filter.$or = [
      { started_at: { $lt: cursor.started_at } },
      { started_at: cursor.started_at, _id: { $lt: cursor._id } },
    ];
  }
  const rows = await Duty.find(filter).select('executive_id pin started_at ended_at status assignment_id')
    .sort({ started_at: -1, _id: -1 }).limit(limit + 1)
    .populate({ path: 'executive_id', select: 'employeeId fullName' }).lean();
  const items = rows.slice(0, limit);
  return { items, next_after: rows.length > limit ? items.at(-1)._id : null };
}

async function route(id, { from, to, after, limit }) {
  const duty = await Duty.findById(id).select('executive_id pin started_at ended_at status').lean();
  if (!duty) throw missingDuty();
  const filter = { duty_id: id };
  if (from || to) filter.captured_at = { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) };
  if (after) {
    const cursor = await LocationPoint.findOne({ _id: after, duty_id: id }).select('captured_at').lean();
    if (!cursor) throw new ApiError(400, 'INVALID_ROUTE_CURSOR', 'Reload the route from its first page.');
    filter.$or = [
      { captured_at: { $gt: cursor.captured_at } },
      { captured_at: cursor.captured_at, _id: { $gt: cursor._id } },
    ];
  }
  const points = await LocationPoint.find(filter).sort({ captured_at: 1, _id: 1 }).limit(limit + 1)
    .select('event_id captured_at received_at location accuracy_m').lean();
  const items = points.slice(0, limit);
  return { duty, points: items, next_after: points.length > limit ? items.at(-1)._id : null };
}

module.exports = { append, stop, live, history, route };
