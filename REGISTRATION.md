# Registration API
POST /api/v1/auth/register — multipart/form-data: full_name, mobile_number, email, selfie (JPEG/PNG, max 5 MiB). Supply a random UUID v4 Idempotency-Key header; retain it privately and reuse it for identical retries.
Returns HTTP 202 with application_reference, application_credential and status. Save the credential securely.
GET /api/v1/auth/registration-status — Authorization: Bearer <application_credential>. Returns status and permitted correction information.
Configure CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET privately in .env. REGISTRATION_SECRET is generated locally and must be retained for repeat receipts.
Cloudinary authenticated image upload uses face coordinates and focus quality analysis. Confirm these features are available on your Cloudinary account.
In Postman choose form-data, use Text for the three contact fields and File for selfie. Use real authorized applicant information. Duplicate contacts return 409. Missing configuration returns 503. Login awaits the biometric provider and admin integration.

## Required mobile OTP before registration

1. POST /api/v1/auth/send-otp with JSON {"mobile_number":"<your mobile>"}.
2. POST /api/v1/auth/verify-otp with JSON {"challengeId":"<returned ID>","otp":"<received SMS code>"}.
3. POST /api/v1/auth/register using the previous multipart fields and the headers Authorization: Bearer <registration_token> and Idempotency-Key: <UUID v4>. Keep both values unchanged when retrying the same submission.
4. Registration returns a separate application credential for status lookup.

Configure TWOFACTOR_API_KEY and optionally TWOFACTOR_TEMPLATE privately in .env. OTP expires after five minutes, with 20 verification attempts, a 60-second resend cooldown, and up to 10 sends per mobile per rolling hour. Registration proof expires after 15 minutes and is bound to the verified mobile and first submission key.

