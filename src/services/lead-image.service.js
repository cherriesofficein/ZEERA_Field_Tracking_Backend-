'use strict';

const { randomUUID } = require('node:crypto');
const cloudinary = require('cloudinary').v2;
const { Lead } = require('../models/lead.model');
const { ApiError } = require('../utils/api-error');

const maxBytes = 5 * 1024 * 1024;
const unavailable = () => new ApiError(503, 'IMAGE_STORAGE_UNAVAILABLE', 'Restaurant image storage is temporarily unavailable.');
const alreadyUploaded = () => new ApiError(409, 'IMAGE_ALREADY_UPLOADED', 'This restaurant already has an image.');

function options(config) {
  const { CLOUDINARY_CLOUD_NAME: cloud_name, CLOUDINARY_API_KEY: api_key, CLOUDINARY_API_SECRET: api_secret } = config;
  if (!cloud_name || !api_key || !api_secret) throw unavailable();
  return { cloud_name, api_key, api_secret, type: 'authenticated', resource_type: 'image' };
}

async function findLead(id, owner) {
  const filter = owner ? { _id: id, assigned_executive_id: owner } : { _id: id };
  const lead = await Lead.findOne(filter).select('+image_asset').lean();
  if (!lead) throw new ApiError(404, 'LEAD_NOT_FOUND', 'Lead not found.');
  return { lead, filter };
}

async function upload(config, id, owner, file) {
  const { lead, filter } = await findLead(id, owner);
  if (lead.image_asset) throw alreadyUploaded();
  const buffer = file?.buffer;
  const jpeg = buffer?.subarray(0, 3).toString('hex') === 'ffd8ff';
  const png = buffer?.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (!jpeg && !png) throw new ApiError(400, 'INVALID_IMAGE', 'Attach a JPEG or PNG restaurant image.');
  const storage = options(config);
  const asset = 'zeera/restaurant-leads/' + randomUUID();
  try {
    const result = await new Promise((resolve, reject) => {
      cloudinary.uploader.upload_stream({
        ...storage, public_id: asset, overwrite: false, allowed_formats: ['jpg', 'png'], timeout: 20000,
      }, (error, data) => error ? reject(unavailable()) : resolve(data)).end(buffer);
    });
    if (result?.type !== 'authenticated' || result.public_id !== asset) throw unavailable();
    const saved = await Lead.updateOne({ ...filter, image_asset: null }, {
      $set: { image_asset: asset, has_image: true },
    });
    if (!saved.matchedCount) {
      const current = await findLead(id, owner);
      if (current.lead.image_asset) throw alreadyUploaded();
      throw new ApiError(409, 'IMAGE_UPLOAD_CONFLICT', 'Upload could not be attached. Try again.');
    }
  } catch (error) {
    try {
      // A connection failure can occur after MongoDB accepts the write.
      if (!await Lead.exists({ _id: id, image_asset: asset })) {
        await cloudinary.uploader.destroy(asset, storage);
      }
    } catch {
      console.warn(JSON.stringify({ event: 'restaurant_image_cleanup_failed' }));
    }
    throw error;
  }
  return { lead_id: id, has_image: true };
}

async function download(config, id, owner) {
  const { lead } = await findLead(id, owner);
  if (!lead.image_asset) throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Restaurant image not found.');
  const storage = options(config);
  try {
    const url = cloudinary.url(lead.image_asset, {
      ...storage, secure: true, sign_url: true, format: 'jpg',
      transformation: [{ width: 1600, height: 1600, crop: 'limit', quality: 'auto' }],
    });
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('image/jpeg')) throw unavailable();
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > maxBytes) throw unavailable();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, length);
  } catch {
    throw unavailable();
  }
}

module.exports = { upload, download, maxBytes };
