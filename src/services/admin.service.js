'use strict';
const mongoose = require('mongoose');
const { randomBytes } = require('node:crypto');
const Registration = require('../models/registration.model');
const Employee = require('../models/employee.model');
const Counter = require('../models/executive-counter.model');
const { ApiError } = require('../utils/api-error');
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Record not found.');
const conflict = () => new ApiError(409, 'APPROVAL_CONFLICT', 'Application cannot be changed in its current state.');
const fields = 'full_name mobile_number email application_reference status correction_fields correction_reason executive_id approved_at createdAt updatedAt';
const view = row => ({
  id: String(row._id), full_name: row.full_name, mobile_number: row.mobile_number, email: row.email,
  application_reference: row.application_reference, status: row.status,
  executive_id: row.executive_id ?? null, approved_at: row.approved_at ?? null,
  correction_fields: row.correction_fields ?? [], correction_reason: row.correction_reason ?? null,
  createdAt: row.createdAt, updatedAt: row.updatedAt,
});
async function list({ status, page, limit }) {
  const filter = status ? { status } : {};
  const [rows, total] = await Promise.all([
    Registration.find(filter).select(fields).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Registration.countDocuments(filter),
  ]);
  return { items: rows.map(view), page, limit, total };
}
async function detail(id) {
  const row = await Registration.findById(id).select(fields).lean();
  if (!row) throw notFound();
  return view(row);
}
async function approve(id) {
  for (let retry = 0; retry < 3; retry++) {
    try {
      return await mongoose.connection.transaction(async session => {
        const row = await Registration.findById(id).select('+selfie_asset').session(session);
        if (!row) throw notFound();
        if (row.status === 'approved' && row.executive_id) return view(row);
        if (row.status !== 'pending') throw conflict();
        const existing = await Employee.findOne({ $or: [{ mobile: row.mobile_number }, { email: row.email }] }).session(session);
        if (existing) throw new ApiError(409, 'EMPLOYEE_CONFLICT', 'An employee already uses these contact details.');
        let executiveId;
        do {
          const counter = await Counter.findOneAndUpdate(
            { _id: 'executive' }, { $inc: { sequence: 1 } },
            { upsert: true, returnDocument: 'after', session },
          );
          executiveId = 'ZFE' + String(counter.sequence).padStart(6, '0');
        } while (await Employee.exists({ employeeId: executiveId }).session(session));
        const approvedAt = new Date();
        await Employee.create([{
          employeeId: executiveId, fullName: row.full_name, mobile: row.mobile_number,
          email: row.email, mobileVerifiedAt: row.createdAt, role: 'EXECUTIVE',
          status: 'ACTIVE', registration: row._id, selfie_asset: row.selfie_asset,
          card_reference: randomBytes(32).toString('hex'), card_version: 1,
          card_revoked_at: null,
        }], { session });
        row.status = 'approved';
        row.executive_id = executiveId;
        row.approved_at = approvedAt;
        row.correction_fields = [];
        row.correction_reason = undefined;
        await row.save({ session });
        return view(row);
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (retry === 2) throw new ApiError(409, 'APPROVAL_CONFLICT', 'Approval conflict. Refresh the application.');
    }
  }
}
async function decide(id, status, reason, correctionFields = []) {
  const row = await Registration.findOneAndUpdate(
    { _id: id, status: 'pending' },
    { $set: { status, correction_reason: reason, correction_fields: correctionFields } },
    { returnDocument: 'after', runValidators: true },
  );
  if (row) return view(row);
  if (!await Registration.exists({ _id: id })) throw notFound();
  throw conflict();
}
module.exports = { list, detail, approve, decide };
