# Zeera Field Executive — Frontend API integration

## Base URL

Local: `http://localhost:3000/api/v1`

Hosted: `https://<your-render-service>.onrender.com/api/v1` (replace with the actual Render service URL).

For Expo configure `EXPO_PUBLIC_API_URL` with the full base URL including `/api/v1`. Browser frontends need their exact origin in the backend CORS_ORIGINS setting. Native mobile apps use the HTTPS API directly.

All examples below use placeholders that must be replaced with real authorised values. Never embed Cloudinary, MongoDB, 2Factor or signing secrets in the frontend.

## API inventory

| Method | Path relative to base URL | Authentication | Success |
|---|---|---|---|
| GET | /health | None | 200 |
| POST | /auth/send-otp | None | 202 |
| POST | /auth/verify-otp | None | 200 |
| POST | /auth/register | Registration token | 202 |
| GET | /auth/registration-status | Application credential | 200 |
| POST | /auth/login/card | Provider integration pending | 503 |
| POST | /auth/login | Provider integration pending | 503 |

Login, admin approval, QR issuance, authenticated profile, logout and duty tracking require further backend work. The current registration credential gives access only to application status.

## Screen sequence

1. Collect full name, email and mobile number locally.
2. Send OTP using the mobile number entered on the form.
3. Verify OTP using the returned challenge ID. Save the returned registration token and expiry privately.
4. Capture a selfie using the camera. Review the entered details and photo.
5. Submit multipart registration with the verified number, registration token and a stable UUID v4 submission key.
6. Display the pending confirmation only after a 202 response. Persist the application credential in secure device storage and use it to check status.
7. Editing the mobile number requires new verification.

## 1. Health check

`GET /health` — No body or authorization.

200 response:

```json
{
  "success": true,
  "data": { "status": "ok", "database": "up" },
  "requestId": "<request ID>"
}
```

503 means the database is unavailable. This check does not confirm 2Factor or Cloudinary readiness.

## 2. Send or resend OTP

`POST /auth/send-otp`

Headers: `Content-Type: application/json`

Request payload:

```json
{
  "mobile_number": "<10-digit Indian mobile number>"
}
```

The number must begin with 6–9. Prefix 91 or +91 is accepted. The backend normalises to +91 format.

202 response:

```json
{
  "success": true,
  "data": {
    "challengeId": "<UUID v4 returned by server>",
    "expiresAt": "<ISO 8601 UTC timestamp>",
    "resendAfterSeconds": 60
  },
  "requestId": "<request ID>"
}
```

Keep the latest challenge ID. The OTP expires after five minutes. Enable resend after the returned cooldown. Resending uses this same endpoint and replaces the previous challenge. The provider may use voice delivery according to the account settings.

## 3. Verify OTP

`POST /auth/verify-otp`

Headers: `Content-Type: application/json`

Request payload:

```json
{
  "challengeId": "<challengeId from send-otp>",
  "otp": "<received OTP>"
}
```

OTP must be a string of 4–8 digits. Preserve leading zeroes.

200 response:

```json
{
  "success": true,
  "data": {
    "registration_token": "<64-character hexadecimal credential>",
    "expiresAt": "<ISO 8601 UTC timestamp>"
  },
  "requestId": "<request ID>"
}
```

The token is valid for 15 minutes, bound to the verified mobile number and the first registration submission key. The app must pass it automatically in the registration Authorization header. Do not display it or log it. A consumed OTP cannot be verified again.

## 4. Register employee

`POST /auth/register`

Headers:

| Header | Value |
|---|---|
| Authorization | Bearer <registration_token> |
| Idempotency-Key | <UUID v4 generated once per submission> |
| Content-Type | multipart/form-data (let the HTTP client set the boundary) |

Multipart payload:

| Field | Type | Validation |
|---|---|---|
| full_name | Text | Required, trimmed, 2–120 characters |
| email | Text | Required, valid email, max 254 characters, lowercase |
| mobile_number | Text | Required, same verified mobile |
| selfie | File | Required, actual JPEG or PNG, at most 5 MiB |

The server checks image dimensions (at least 320 × 320), one detected face (at least 100 × 100), and Cloudinary focus quality (at least 0.5). The selfie is stored as an authenticated Cloudinary asset. If a photo is rejected, allow a retake. Reuse the submission key on retry before a receipt exists. Once submitted successfully, an identical retry requires the same payload, original token and key.

202 response:

```json
{
  "success": true,
  "data": {
    "application_reference": "<private application UUID>",
    "application_credential": "<64-character hexadecimal credential>",
    "status": "pending"
  },
  "requestId": "<request ID>"
}
```

Save the application credential securely. Registration does not assign an executive ID.

### React Native / Expo upload example

```js
// Use the URI returned by the camera and the token from verify-otp.
// Generate and retain submissionKey once per registration.
const form = new FormData();
form.append('full_name', fullName);
form.append('email', email);
form.append('mobile_number', verifiedMobile);
form.append('selfie', {
  uri: selfieUri,
  name: 'selfie.jpg',
  type: 'image/jpeg',
});
const response = await fetch(
  process.env.EXPO_PUBLIC_API_URL + '/auth/register',
  {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + registrationToken,
      'Idempotency-Key': submissionKey,
    },
    body: form,
  }
);
const result = await response.json();
if (!response.ok || !result.success) {
  throw new Error(result.error?.message || 'Registration failed');
}
return result.data;
```

For PNG use the corresponding file name and MIME type. Generate the UUID with Expo Crypto's randomUUID or an equivalent compatible secure UUID generator. Do not generate a fresh UUID for every retry.

## 5. Registration status

`GET /auth/registration-status`

Header: `Authorization: Bearer <application_credential>`

No body.

200 response:

```json
{
  "success": true,
  "data": {
    "application_reference": "<application UUID>",
    "status": "pending"
  },
  "requestId": "<request ID>"
}
```

Possible statuses: pending, approved, correction_required, rejected. For correction_required, the response can also contain correction_fields (string array) and correction_reason (string). Show the relevant status screen. Administrative updates and correction submission endpoints are pending implementation.

## 6. Login endpoints reserved

POST /auth/login/card and POST /auth/login currently return HTTP 503 with code LOGIN_UNAVAILABLE. Integrate after the admin and biometric contracts are complete. There is no supported login payload yet.

## Error handling

All application errors use this shape:

```json
{
  "success": false,
  "error": {
    "code": "REGISTRATION_TOKEN_REQUIRED",
    "message": "Pass data.registration_token from verify-otp as the Bearer token."
  },
  "requestId": "<request ID>"
}
```

| HTTP | Error code | Frontend action |
|---|---|---|
| 400 | INVALID_INPUT, INVALID_UPLOAD, INVALID_REQUEST | Show validation feedback |
| 401 | INVALID_CHALLENGE, OTP_EXPIRED | Request a fresh OTP |
| 401 | OTP_REJECTED | Ask user to check OTP or resend |
| 401 | REGISTRATION_TOKEN_REQUIRED | Attach verified registration token |
| 401 | INVALID_REGISTRATION_TOKEN, REGISTRATION_TOKEN_EXPIRED | Repeat mobile verification |
| 401 | UNAUTHORIZED | Application credential invalid; contact support |
| 409 | REGISTRATION_CONFLICT | Contact account support |
| 409 | REGISTRATION_KEY_CHANGED | Reuse original submission key |
| 413 | INVALID_UPLOAD, BODY_TOO_LARGE | Reduce image / request size |
| 415 | INVALID_CONTENT_TYPE, UNSUPPORTED_ENCODING | Correct request encoding |
| 422 | SELFIE_QUALITY | Retake a well-lit clear selfie |
| 429 | OTP_LIMIT, OTP_ATTEMPTS_EXCEEDED, RATE_LIMITED | Wait before retrying |
| 503 | OTP_UNAVAILABLE | Retry later; report request ID |
| 503 | SELFIE_STORAGE_UNCONFIGURED, REGISTRATION_UNAVAILABLE | Backend configuration or storage failure |
| 503 | SERVICE_UNAVAILABLE, LOGIN_UNAVAILABLE | Service or integration unavailable |
| 500 | INTERNAL_ERROR | Show a generic error and report request ID |

Route-level rate limiting may return plain text instead of the JSON error envelope. Handle HTTP status even when a response is not JSON. Current source limits: 120 requests/minute globally per IP, 20 combined OTP requests/15 minutes per IP, 10 registration requests/15 minutes per IP, 60-second resend cooldown, maximum 10 sends per mobile per rolling hour and 20 verification attempts per challenge. The provider may impose stricter limits.

Preserve form state during retries. Keep the application credential separate from the short-lived registration token; both must stay out of logs and analytics.

## Postman collection

Import ZEERA_Field_Tracking.postman_collection.json. Set collection variable baseUrl to the actual hosted API base URL. Enter authorised name, email and phone in collection variables, choose the selfie file in the registration request, and run send OTP, verify OTP, register, status in order. The scripts store challenge ID, registration token and application credential automatically. Enter the real received OTP before verification. Use a fresh submission key only for a new registration attempt. Example payloads in this document are illustrative and do not create any data by themselves.


