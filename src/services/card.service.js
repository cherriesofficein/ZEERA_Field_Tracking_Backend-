'use strict';
const cloudinary = require('cloudinary').v2;
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const Employee = require('../models/employee.model');
const Registration = require('../models/registration.model');
const { ApiError } = require('../utils/api-error');
async function fetchSelfie(config, asset) {
  if (!config.CLOUDINARY_CLOUD_NAME || !config.CLOUDINARY_API_KEY || !config.CLOUDINARY_API_SECRET) {
    throw new ApiError(503, 'SELFIE_STORAGE_UNCONFIGURED', 'Private selfie storage is unavailable.');
  }
  try {
    const url = cloudinary.url(asset, {
      cloud_name: config.CLOUDINARY_CLOUD_NAME, api_key: config.CLOUDINARY_API_KEY,
      api_secret: config.CLOUDINARY_API_SECRET, type: 'authenticated',
      resource_type: 'image', secure: true, sign_url: true,
      format: 'jpg', transformation: [{ width: 600, height: 700, crop: 'fill', gravity: 'face' }],
    });
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw Error('Download failure');
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > 5 * 1024 * 1024) throw Error('Image too large');
    return data;
  } catch {
    throw new ApiError(503, 'SELFIE_UNAVAILABLE', 'Unable to retrieve the private selfie.');
  }
}
async function registrationSelfie(config, id) {
  const row = await Registration.findById(id).select('+selfie_asset').lean();
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Registration not found.');
  return fetchSelfie(config, row.selfie_asset);
}
async function getIssuedCard(executiveId) {
  const employee = await Employee.findOne({
    employeeId: executiveId, role: 'EXECUTIVE', status: 'ACTIVE',
    card_revoked_at: null, card_version: { $gte: 1 }, mobileVerifiedAt: { $type: 'date' },
  })
    .select('+selfie_asset +card_reference').lean();
  if (!employee?.selfie_asset || !/^[a-f0-9]{64}$/.test(employee.card_reference ?? '') ||
      !employee.registration || !await Registration.exists({
        _id: employee.registration, status: 'approved', executive_id: employee.employeeId,
      })) {
    throw new ApiError(404, 'CARD_NOT_FOUND', 'Active card not found.');
  }
  return employee;
}

function renderQr(employee) {
  const payload = JSON.stringify({
    full_name: employee.fullName,
    executive_id: employee.employeeId,
    phone_number: employee.mobile,
    designation: 'Field Executive',
    card_reference: employee.card_reference,
  });
  return QRCode.toBuffer(payload, { errorCorrectionLevel: 'M', width: 600, margin: 4 });
}

async function createCardQr(executiveId) {
  return renderQr(await getIssuedCard(executiveId));
}

async function createCard(config, executiveId) {
  const employee = await getIssuedCard(executiveId);
  const [photo, qr] = await Promise.all([
    fetchSelfie(config, employee.selfie_asset),
    renderQr(employee),
  ]);
  const doc = new PDFDocument({ size: [242.65, 153.07], margin: 0, info: { Title: 'Zeera company ID card' } });
  const chunks = [];
  const result = new Promise((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.rect(0, 0, 242.65, 153.07).fill('#FFFFFF');
  doc.rect(0, 0, 242.65, 30).fill('#123C35');
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(15).text('ZEERA', 10, 7);
  doc.font('Helvetica').fontSize(7).text('FIELD EXECUTIVE', 140, 12, { width: 92, align: 'right' });
  doc.image(photo, 10, 38, { fit: [58, 65], align: 'center', valign: 'center' });
  doc.fillColor('#123C35').font('Helvetica-Bold').fontSize(11).text(employee.fullName, 75, 40, { width: 158, height: 29, ellipsis: true });
  doc.font('Helvetica').fontSize(9).text('Executive ID', 75, 73);
  doc.font('Helvetica-Bold').fontSize(11).text(employee.employeeId, 75, 84, { width: 94 });
  doc.font('Helvetica').fontSize(8).text(employee.mobile, 75, 108, { width: 94 });
  doc.image(qr, 163, 69, { width: 72 });
  doc.fillColor('#123C35').font('Helvetica').fontSize(6.5).text('Cherries Technology Private Limited', 10, 142, { width: 223, align: 'center' });
  doc.end();
  return result;
}
module.exports = { registrationSelfie, createCard, createCardQr };
