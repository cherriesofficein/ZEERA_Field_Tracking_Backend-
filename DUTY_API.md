# Zeera location check and duty start

Use the Node API base URL `https://zeera-field-tracking-backend.onrender.com/api/v1` after deploying this version. Both requests require `Authorization: Bearer <executive-access-token>` and `Content-Type: application/json`.

## Request payload

Send a fresh foreground location sample to both endpoints. Values below illustrate the shape. Generate captured_at from the device observation timestamp each time.

```json
{
  "latitude": 22.5726,
  "longitude": 88.3639,
  "accuracy_m": 25,
  "captured_at": "2026-12-24T09:00:00Z"
}
```

Accuracy must be positive and no more than 100 metres to qualify. Samples must be newer than 60 seconds with up to five seconds of future clock skew. The server derives the signed-in executive and resolves the PIN. Extra fields, including PIN and executive ID, are rejected.

## Check location

`POST /mobile/duty/eligibility` returns HTTP 200 for an ordinary eligibility decision.

```json
{
  "success": true,
  "data": {
    "eligible": true,
    "detected_pin": "700001",
    "assigned_pins": ["700001"],
    "reason": null,
    "expires_at": "2026-12-24T09:01:00.000Z"
  },
  "requestId": "<request-id>"
}
```

A denial has eligible=false and expires_at=null. Reason codes are NO_ACTIVE_ASSIGNMENT, PIN_MISMATCH, LOCATION_TOO_OLD, LOCATION_INACCURATE and PIN_UNRESOLVED. Detected PIN can be null. An assignment ending earlier shortens the expiry.

## Start duty

`POST /mobile/duty/start` takes the same payload with a fresh sample and the additional header `Idempotency-Key: <UUID v4>`. Generate the key once per Start Duty action and reuse it for network retries. Reusing the key returns the same duty ID with HTTP 201. The receipt reflects the duty?s current status. An ended duty also includes ended_at.

```json
{
  "success": true,
  "data": {
    "_id": "<duty-id>",
    "executive_id": "<employee MongoDB id>",
    "assignment_id": "<original assignment id>",
    "territory_id": "<territory id>",
    "pin": "700001",
    "started_at": "<server UTC timestamp>",
    "status": "active"
  },
  "requestId": "<request-id>"
}
```

The server resolves the PIN again and checks the assignment and active territory when saving. A location denial returns HTTP 403 with the reason as error.code. TERRITORY_NOT_ASSIGNED means the assignment ended or territory became unavailable. DUTY_ALREADY_ACTIVE returns HTTP 409 for a different start key. A partial unique index enforces one active duty per executive. Visits should use the persisted assignment_id. Stop duty and location tracking are documented in [LOCATION_TRACKING_API.md](LOCATION_TRACKING_API.md). Visit recording is outside this update.

## Frontend integration

1. After sign-in, call GET /mobile/territories. Skip permission and keep Start Duty disabled when there are no active assignments.
2. Get foreground location permission and send the current observation to eligibility. Show detected_pin and assigned_pins. Enable Start Duty only when eligible is true and expires_at is current.
3. Clear eligibility on expiry, assignment refresh, foreground resume, sign-out or account change. Ignore responses from a superseded request or session.
4. On Start Duty, obtain a new sample and submit with the action's UUID. Display on-duty only after HTTP 201 with data.status set to active. On a network timeout retry with the same key. For a location denial, run a new check.

Both endpoints return 401 for an invalid session, 400 for malformed requests, 429 for rate limits and 503 GEOCODER_UNAVAILABLE when the provider is unavailable or unconfigured. Keep duty disabled on these errors. Handle device permission, disabled location services and missing accuracy before uploading.

## Deploy and test

Enable Google Geocoding API and configure GOOGLE_GEOCODING_API_KEY in the Node service environment. Restrict the key to that Google API and keep it on the server. The geocoder receives latitude and longitude only. Zeera stores the matched PIN and IDs, with no raw coordinates in the duty record or application logs. Keep the Python service configuration as it is. Deploy the Node backend against transaction-capable MongoDB Atlas. Test with consenting executives on Android and iOS in representative PINs, including boundaries, expiry, revoked assignments and concurrent retries.

Device coordinates may be spoofed and reverse-geocoded PINs do not enforce precise postal boundaries. [Google reverse-geocoding API](https://developers.google.com/maps/documentation/geocoding/guides-v3/requests-reverse-geocoding)
