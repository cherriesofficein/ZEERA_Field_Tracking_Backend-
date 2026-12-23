'use strict';
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: String,
  sequence: { type: Number, required: true, min: 0 },
}, { versionKey: false });
module.exports = mongoose.model('ExecutiveCounter', schema);
