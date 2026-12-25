'use strict';

const mongoose = require('mongoose');
const Employee = require('../models/employee.model');
const OtpChallenge = require('../models/otp-challenge.model');
const Registration = require('../models/registration.model');
const Territory = require('../models/territory.model');
const TerritoryAssignment = require('../models/territory-assignment.model');
const Duty = require('../models/duty.model');
const LocationPoint = require('../models/location-point.model');
const LatestLocation = require('../models/latest-location.model');
const Session = require('../models/session.model');
const LoginChallenge = require('../models/login-challenge.model');
const Counter = require('../models/executive-counter.model');
const { Lead } = require('../models/lead.model');
const Visit = require('../models/visit.model');
const Followup = require('../models/followup.model');
const LeadAudit = require('../models/lead-audit.model');

mongoose.connection.on('error', error => {
  console.error(JSON.stringify({ event: 'mongodb_error', type: error.name, code: error.code }));
});

async function connectDatabase(uri) {
  await mongoose.connect(uri, {
    dbName: 'zeera_field',
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
    serverSelectionTimeoutMS: 30000,
    connectTimeoutMS: 15000,
  });
  await Counter.createCollection();
  // Do not accept registrations until MongoDB enforces all uniqueness constraints.
  for (const model of [
    Employee, Registration, Session, OtpChallenge, LoginChallenge, Territory,
    TerritoryAssignment, Duty, LocationPoint, LatestLocation, Lead, Visit, Followup, LeadAudit,
  ]) {
    try {
      await model.createIndexes();
    } catch (error) {
      console.error(JSON.stringify({ event: 'mongodb_index_failed', model: model.modelName, type: error.name, code: error.code }));
      throw error;
    }
  }
}

async function pingDatabase() {
  const connection = mongoose.connection;
  if (connection.readyState !== mongoose.ConnectionStates.connected) return false;

  try {
    const result = await connection.db.command({ ping: 1 }, { timeoutMS: 2000 });
    return result.ok === 1;
  } catch {
    return false;
  }
}

module.exports = { connectDatabase, pingDatabase, disconnectDatabase: () => mongoose.disconnect() };





