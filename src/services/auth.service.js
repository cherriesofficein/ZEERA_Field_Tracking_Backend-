'use strict';

const Employee = require('../models/employee.model');
const { sendChallenge, consumeChallenge } = require('./otp.service');
const { createSession } = require('./session.service');
const { ApiError, unauthorized } = require('../utils/api-error');

function conflict() {
  return new ApiError(409, 'REGISTRATION_CONFLICT', 'Employee ID or mobile number already registered.');
}

async function register(config, { employeeId, fullName, mobile }, requestDigest) {
  if (!config.ALLOW_EMPLOYEE_REGISTRATION) {
    throw new ApiError(403, 'REGISTRATION_DISABLED', 'Self-registration is disabled.');
  }
  if (await Employee.exists({ $or: [{ employeeId }, { mobile }] })) throw conflict();
  return sendChallenge(config, { purpose: 'REGISTER', employeeId, fullName, mobile }, requestDigest);
}

async function login(config, { mobile }, requestDigest) {
  const employee = await Employee.findOne({ mobile }).lean();
  if (!employee || !Employee.canSignIn(employee)) throw unauthorized();
  return sendChallenge(config, { purpose: 'LOGIN', mobile, employee: employee._id }, requestDigest);
}

function profile(employee) {
  const { employeeId, fullName, mobile, mobileVerifiedAt, role, status } = employee;
  return { employeeId, fullName, mobile, mobileVerifiedAt, role, status };
}

async function verify(config, { challengeId, otp }) {
  const challenge = await consumeChallenge(config, challengeId, otp);
  let employee;
  if (challenge.purpose === 'REGISTER') {
    if (!config.ALLOW_EMPLOYEE_REGISTRATION) {
      throw new ApiError(403, 'REGISTRATION_DISABLED', 'Self-registration is disabled.');
    }
    try {
      employee = await Employee.create({
        employeeId: challenge.employeeId, fullName: challenge.fullName,
        mobile: challenge.mobile, mobileVerifiedAt: new Date(),
      });
    } catch (error) {
      if (error.code === 11000) throw conflict();
      throw error;
    }
  } else if (challenge.purpose === 'LOGIN') {
    employee = await Employee.findOne({ _id: challenge.employee, mobile: challenge.mobile }).lean();
  }
  if (!employee || !Employee.canSignIn(employee)) throw unauthorized();
  const tokens = await createSession(config, employee);
  return { employee: profile(employee), ...tokens };
}

module.exports = { register, login, verify, profile };
