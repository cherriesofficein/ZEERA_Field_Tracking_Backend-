const { createHash, createHmac, randomUUID } = require('node:crypto');
const cloudinary = require('cloudinary').v2;
const Registration = require('../models/registration.model');
const { requireVerifiedMobile } = require('./registration-otp.service');
const { ApiError } = require('../utils/api-error');
const hash = value => createHash('sha256').update(value).digest('hex');
const unavailable = () => new ApiError(503,'REGISTRATION_UNAVAILABLE','Registration temporarily unavailable.');
const conflict = () => new ApiError(409,'REGISTRATION_CONFLICT','Contact account support.');
function receipt(application, credential) {
  return { application_reference: application.application_reference, application_credential: credential, status: application.status };
}
async function register(config, body, file, key, token) {
  if (!config.REGISTRATION_SECRET) throw unavailable();
  const credential = createHmac('sha256', config.REGISTRATION_SECRET).update(key).digest('hex');
  const credential_digest = hash(credential);
  const request_digest = hash(JSON.stringify([body,hash(file.buffer)]));
  const existing = await Registration.findOne({ credential_digest }).select('+request_digest +verification_digest');
  if (existing) {
    if (existing.request_digest !== request_digest || existing.verification_digest !== hash(token)) throw new ApiError(409,'IDEMPOTENCY_CONFLICT','This submission key belongs to another request. Start a new submission with a new key.');
    return receipt(existing, credential);
  }
  if (await Registration.exists({ $or: [{email:body.email},{mobile_number:body.mobile_number}] })) throw conflict();
  if (!config.CLOUDINARY_CLOUD_NAME || !config.CLOUDINARY_API_KEY || !config.CLOUDINARY_API_SECRET) throw new ApiError(503,'SELFIE_STORAGE_UNCONFIGURED','Cloudinary selfie storage configuration is missing.');
  await requireVerifiedMobile(body.mobile_number, token);
  const options = { cloud_name:config.CLOUDINARY_CLOUD_NAME, api_key:config.CLOUDINARY_API_KEY, api_secret:config.CLOUDINARY_API_SECRET, secure:true };
  const public_id = 'zeera-enrolment/' + randomUUID();
  let saved = false;
  try {
    const result = await new Promise((resolve,reject) => {
      cloudinary.uploader.upload_stream({...options, public_id, type:'authenticated', resource_type:'image', overwrite:false, faces:true, allowed_formats:['jpg','png'], quality_analysis:true, timeout:20000}, (err,data)=>err?reject(unavailable()):resolve(data)).end(file.buffer);
    });
    if (result.type !== 'authenticated' || !Array.isArray(result.faces) || result.faces.length !== 1 ||
        result.width < 320 || result.height < 320 || result.faces[0][2] < 100 || result.faces[0][3] < 100 ||
        typeof result.quality_analysis?.focus !== 'number' || result.quality_analysis.focus < 0.5) {
      throw new ApiError(422,'SELFIE_QUALITY','Submit a clear selfie containing one visible face.');
    }
    const application = await Registration.create({...body, application_reference: randomUUID(), credential_digest, request_digest, verification_digest:hash(token), selfie_asset:public_id});
    saved = true;
    return receipt(application,credential);
  } catch(error) {
    if (error.code === 11000) {
      const prior = await Registration.findOne({credential_digest}).select('+request_digest +verification_digest');
      if (prior && prior.request_digest === request_digest && prior.verification_digest === hash(token)) return receipt(prior,credential);
      throw conflict();
    }
    if (error instanceof ApiError) throw error;
    throw unavailable();
  } finally {
    if (!saved) {
      try { await cloudinary.uploader.destroy(public_id,{...options,type:'authenticated',resource_type:'image',invalidate:true}); }
      catch { console.error(JSON.stringify({event:'enrolment_asset_cleanup_failed'})); }
    }
  }
}
async function status(credential) {
  const application = await Registration.findOne({credential_digest:hash(credential)}).lean();
  if (!application) throw new ApiError(401,'UNAUTHORIZED','Invalid application credential.');
  return {application_reference:application.application_reference,status:application.status,
    ...(application.status === 'correction_required' ? {correction_fields:application.correction_fields,correction_reason:application.correction_reason}: {})};
}
module.exports = {register,status};




