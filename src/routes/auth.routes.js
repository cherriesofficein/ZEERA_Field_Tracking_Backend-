const router = require('express').Router();
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');
const { z } = require('zod');
const { ApiError } = require('../utils/api-error');
const service = require('../services/registration.service');
const otp = require('../services/registration-otp.service');
const upload = multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:3,parts:4,fieldSize:512}}).single('selfie');
const schema = z.strictObject({
  full_name:z.string().trim().min(2).max(120).transform(v=>v.normalize('NFC').replace(/\s+/g,' ')),
  mobile_number:z.string().trim().regex(/^(?:\+?91)?[6-9]\d{9}$/).transform(v=>'+91'+v.slice(-10)),
  email:z.string().trim().toLowerCase().max(254).email()
});
const otpLimit = rateLimit({windowMs:15*60000,limit:20,legacyHeaders:false,standardHeaders:'draft-7'});
router.post('/send-otp',otpLimit,async(req,res)=>{
  const input=z.strictObject({mobile_number:schema.shape.mobile_number}).safeParse(req.body);
  if (!input.success) throw new ApiError(400,'INVALID_INPUT','Enter a valid mobile number.');
  res.status(202).json({success:true,data:await otp.send(req.app.locals.auth,input.data.mobile_number),requestId:res.locals.requestId});
});
router.post('/verify-otp',otpLimit,async(req,res)=>{
  const input=z.strictObject({challengeId:z.uuidv4(),otp:z.string().regex(/^\d{4,8}$/)}).safeParse(req.body);
  if (!input.success) throw new ApiError(400,'INVALID_INPUT','Enter the challenge ID and OTP.');
  res.json({success:true,data:await otp.verify(req.app.locals.auth,input.data.challengeId,input.data.otp),requestId:res.locals.requestId});
});
router.post('/register',rateLimit({windowMs:15*60000,limit:10,legacyHeaders:false,standardHeaders:'draft-7'}),(req,res,next)=>{
  if (!req.is('multipart/form-data')) return next(new ApiError(415,'INVALID_CONTENT_TYPE','Use multipart/form-data.'));
  upload(req,res,error=>next(error?new ApiError(error.code==='LIMIT_FILE_SIZE'?413:400,'INVALID_UPLOAD','Invalid selfie or form fields.'):undefined));
},async(req,res)=>{
  const parsed=schema.safeParse(req.body);
  const key=z.uuidv4().safeParse(req.get('Idempotency-Key'));
  const bytes=req.file?.buffer;
  const jpeg=bytes?.subarray(0,3).equals(Buffer.from([255,216,255]));
  const png=bytes?.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (!parsed.success||!key.success||(!jpeg&&!png)) throw new ApiError(400,'INVALID_INPUT','Provide full_name, mobile_number, email, JPEG or PNG selfie and UUID v4 Idempotency-Key.');
  const token=/^Bearer\s+([a-f0-9]{64})$/i.exec((req.get('authorization')||'').trim());
  if (!token) throw new ApiError(401,'REGISTRATION_TOKEN_REQUIRED','Pass data.registration_token from verify-otp as the Bearer token.');
  const data=await service.register(req.app.locals.auth,parsed.data,req.file,key.data,token[1].toLowerCase());
  res.status(202).json({success:true,data,requestId:res.locals.requestId});
});
router.get('/registration-status',async(req,res)=>{
  const credential=/^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization')||'');
  if (!credential) throw new ApiError(401,'UNAUTHORIZED','Invalid application credential.');
  res.json({success:true,data:await service.status(credential[1]),requestId:res.locals.requestId});
});
const { verifyCard, completeLogin } = require('../services/card-login.service');
function loginRateLimit(windowMs, limit) {
  return rateLimit({
    windowMs, limit, legacyHeaders: false, standardHeaders: 'draft-7',
    handler: (req, res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Wait before trying again.')),
  });
}
const loginLimit = loginRateLimit(15 * 60_000, 20);
const readinessLimit = loginRateLimit(60_000, 60);
router.get('/login/readiness',readinessLimit,async(req,res)=>{
  const status=await require('../services/face-verification.service').readiness(req.app.locals.auth);
  res.json({success:true,data:{verification_status:status},requestId:res.locals.requestId});
});
const { parseCardReference } = require('../utils/card-reference');
const cardScan = z.strictObject({ card_reference: z.string().trim().min(1).max(2048) });
router.post('/login/card',loginLimit,async(req,res)=>{
  const input = cardScan.safeParse(req.body);
  const scan = input.success ? parseCardReference(input.data.card_reference) : null;
  if (!scan) throw new ApiError(400,'INVALID_INPUT','Scan the QR printed on a backend-issued Zeera company card.');
  const data=await verifyCard(scan, req.app.locals.auth);
  res.json({success:true,data,requestId:res.locals.requestId});
});
const loginUpload = multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:1,parts:2,fieldSize:128}}).single('selfie');
router.post('/login',loginLimit,(req,res,next)=>{
  if (!req.is('multipart/form-data')) return next(new ApiError(415,'INVALID_CONTENT_TYPE','Use multipart/form-data.'));
  loginUpload(req,res,error=>next(error?new ApiError(error.code==='LIMIT_FILE_SIZE'?413:400,'INVALID_UPLOAD','Invalid selfie upload.'):undefined));
},async(req,res)=>{
  const input=z.strictObject({challenge_id:z.string().regex(/^[a-f0-9]{64}$/)}).safeParse(req.body);
  const bytes=req.file?.buffer;
  const jpeg=bytes?.subarray(0,3).equals(Buffer.from([255,216,255]));
  const png=bytes?.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (!input.success || (!jpeg && !png)) throw new ApiError(400,'INVALID_INPUT','Provide the challenge ID and a JPEG or PNG selfie.');
  const data=await completeLogin(req.app.locals.auth,input.data.challenge_id,bytes,res.locals.requestId);
  res.json({success:true,data,requestId:res.locals.requestId});
});
const { authenticate } = require('../middlewares/auth.middleware');
const { revokeSession } = require('../services/session.service');
const { registrationSelfie } = require('../services/card.service');
const profileImagePath = '/profile/image';
router.get('/profile', authenticate, (req,res)=>{
  const employee = req.auth.employee;
  res.json({success:true,data:{
    executive_id:employee.employeeId,full_name:employee.fullName,
    mobile_number:employee.mobile,email:employee.email,
    account_status:employee.status,last_login_at:employee.last_login_at ?? req.auth.verifiedAt,
    executive_image_path: employee.registration ? '/api/v1/auth' + profileImagePath : null,
  },requestId:res.locals.requestId});
});  
router.post('/logout', authenticate, async(req,res)=>{
  await revokeSession(req.auth.sessionId,req.auth.employee._id);
  res.json({success:true,data:{loggedOut:true},requestId:res.locals.requestId});
});
router.get(profileImagePath, authenticate, async (req, res) => {
  const registrationId = req.auth.employee.registration;
  if (!registrationId) throw new ApiError(404, 'PROFILE_IMAGE_NOT_FOUND', 'Profile image not found.');
  const photo = await registrationSelfie(req.app.locals.auth, registrationId);
  res.set('Cache-Control', 'private, no-store').type('jpeg').send(photo);
});
module.exports=router;








