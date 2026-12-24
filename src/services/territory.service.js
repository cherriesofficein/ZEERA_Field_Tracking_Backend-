'use strict';

const mongoose = require('mongoose');
const Territory = require('../models/territory.model');
const Assignment = require('../models/territory-assignment.model');
const Employee = require('../models/employee.model');
const Registration = require('../models/registration.model');
const { ApiError } = require('../utils/api-error');

const missing = () => new ApiError(404, 'NOT_FOUND', 'Territory or assignment not found.');
const currentWindow = now => ({
  status: 'assigned', valid_from: { $lte: now },
  $or: [{ valid_to: null }, { valid_to: { $gt: now } }],
});

async function list(model, filter, { page, limit }, sort) {
  const rows = await model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean();
  const total = await model.countDocuments(filter);
  return { items: rows, page, limit, total };
}

async function createTerritory(input) {
  try {
    return await Territory.create(input);
  } catch (error) {
    if (error.code === 11000) throw new ApiError(409, 'PIN_EXISTS', 'This PIN already has a territory.');
    throw error;
  }
}

async function updateTerritory(id, { boundary, ...fields }) {
  const update = { $set: fields };
  if (boundary === null) update.$unset = { boundary: 1 };
  else if (boundary !== undefined) update.$set.boundary = boundary;
  const row = await Territory.findByIdAndUpdate(id, update, { returnDocument: 'after', runValidators: true }).lean();
  if (!row) throw missing();
  return row;
}

async function assign(input, allowShared) {
  const { executive_id, territory_ids, valid_from, valid_to, assigned_by } = input;
  return mongoose.connection.transaction(async session => {
    // Write-lock each territory before checking overlaps. Concurrent transactions
    // touching the same territory retry against a fresh snapshot.
    for (const id of [...territory_ids].sort()) {
      const locked = await Territory.updateOne({ _id: id, active: true }, { $inc: { assignment_revision: 1 } }, { session });
      if (!locked.matchedCount) throw new ApiError(409, 'TERRITORY_UNAVAILABLE', 'All selected territories must exist and be active.');
    }
    const employee = await Employee.findOne({ employeeId: executive_id, status: 'ACTIVE', role: 'EXECUTIVE' }).session(session).lean();
    if (!employee?.registration || !await Registration.exists({
      _id: employee.registration, status: 'approved', executive_id,
    }).session(session)) {
      throw new ApiError(409, 'EXECUTIVE_UNAVAILABLE', 'Select an active, approved executive.');
    }
    const overlap = await Assignment.exists({
      territory_id: { $in: territory_ids }, status: { $ne: 'cancelled' },
      ...(allowShared ? { executive_id: employee._id } : {}),
      ...(valid_to ? { valid_from: { $lt: valid_to } } : {}),
      $or: [{ valid_to: null }, { valid_to: { $gt: valid_from } }],
    }).session(session);
    if (overlap) throw new ApiError(409, 'ASSIGNMENT_OVERLAP', 'An assignment already overlaps the requested dates.');
    return Assignment.insertMany(territory_ids.map(territory_id => ({
      executive_id: employee._id, territory_id, valid_from, valid_to, assigned_by,
    })), { session });
  });
}

async function end(id) {
  return mongoose.connection.transaction(async session => {
    const row = await Assignment.findById(id).session(session);
    if (!row) throw missing();
    const now = new Date();
    if (row.status !== 'assigned' || (row.valid_to && row.valid_to <= now)) return row;
    await Territory.updateOne({ _id: row.territory_id }, { $inc: { assignment_revision: 1 } }, { session });
    if (row.valid_from > now) row.status = 'cancelled';
    else {
      row.valid_to = now;
      row.status = 'ended';
    }
    return row.save({ session });
  });
}

async function currentAssignments(executiveId, now = new Date()) {
  const rows = await Assignment.find({ executive_id: executiveId, ...currentWindow(now) })
    .populate({ path: 'territory_id', match: { active: true } }).sort({ valid_from: -1 }).lean();
  return rows.filter(row => row.territory_id).map(({ territory_id, ...assignment }) => ({
    ...assignment, territory_id: territory_id._id, territory: territory_id,
  }));
}

async function requireDutyAssignment(executiveId, territoryId, now = new Date(), session) {
  const assignment = await Assignment.findOne({
    executive_id: executiveId, territory_id: territoryId, ...currentWindow(now),
  }).session(session ?? null).lean();
  const territory = assignment && await Territory.exists({ _id: territoryId, active: true }).session(session ?? null);
  if (!territory) throw new ApiError(403, 'TERRITORY_NOT_ASSIGNED', 'An active territory assignment is required for duty.');
  return assignment;
}

module.exports = { list, createTerritory, updateTerritory, assign, end, currentAssignments, requireDutyAssignment };
