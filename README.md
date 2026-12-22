# Zeera Field Executive API

Phase 2 adds passwordless employee authentication alongside the read-only health check. The service creates indexes on `employees`, `otpchallenges`, and `sessions` in `zeera_field` before listening. The MongoDB principal needs permission to create these indexes. No accounts are provisioned at startup.

## Run locally

Use Node.js 24 and a running, authorised MongoDB Community Server. Run `npm ci` from the project directory on a fresh checkout. Set `MONGODB_URI` privately in the project-root `.env` before starting. This file is ignored by Git. Create it locally on fresh checkouts or use the service environment. Existing environment variables take precedence.

| Variable | Configuration |
| --- | --- |
| `MONGODB_URI` | Required. Use an authorised `mongodb://` or `mongodb+srv://` URI. Omit the database path or specify `/zeera_field`. Use `authSource` if authentication uses a different database. |
| `PORT` | Integer from 1 through 65535. Defaults to 3000. |
| `NODE_ENV` | `development` by default. Also accepts `test` and `production`. |
| `TRUST_PROXY` | Defaults to `false`. Set to `true` only behind a local reverse proxy that overwrites forwarding headers. |
| `CORS_ORIGINS` | Leave empty for same-origin browser access and non-browser clients. To allow cross-origin browser reads later, list exact HTTP or HTTPS origins separated by commas, without paths or trailing slashes. |
| `JWT_ACCESS_SECRET` | Independent random signing key for access tokens, 64–128 lowercase hex characters. |
| `JWT_REFRESH_SECRET` | Different random signing key for refresh tokens, 64–128 lowercase hex characters. |
| `TWOFACTOR_API_KEY` | Private 2Factor SMS OTP API key. Configure an authorised, funded account. |
| `TWOFACTOR_TEMPLATE` | Optional approved AUTOGEN template name. Leave empty for the provider default. |
| `ALLOW_EMPLOYEE_REGISTRATION` | Defaults to `false`. Set to `true` only if the company permits mobile-verified self-registration without a roster match. |

Production startup requires both signing keys and the provider key. In development, incomplete credentials leave health available. Authentication fails with 503 when signing keys are missing. Sending and verifying OTPs also require the provider key. Supply real secrets through a protected environment file or secret manager. Use independent sets per environment. Restart after changing the configuration.

To generate the two signing keys locally without displaying them, run this command from the project directory with the private `.env` already present. It only fills missing or blank signing keys. Use the same pair across processes for a deployment.

```sh
node -e "const fs=require('node:fs'), crypto=require('node:crypto'), {parseEnv}=require('node:util');let s=fs.readFileSync('.env','utf8');for(const k of ['JWT_ACCESS_SECRET','JWT_REFRESH_SECRET']){if(parseEnv(s)[k])continue;const line=k+'='+crypto.randomBytes(48).toString('hex');const re=new RegExp('^'+k+'=.*$','m');s=re.test(s)?s.replace(re,line):s+'\n'+line+'\n'}fs.writeFileSync('.env',s,{mode:384})"
```

Keep credentials out of shell history, source control, and request URLs. Percent-encode reserved characters in database credentials.

Use `npm start` for normal startup or `npm run dev` to restart automatically on JavaScript changes. Restart manually after editing `.env`. The server binds to IPv4 loopback after the initial database connection succeeds. Invalid configuration, a failed initial connection, or a busy port causes exit code 1.

## Verify service health

From a second terminal on the server, run the following command with the configured port. Use `curl.exe` in Windows PowerShell.

```sh
curl -i http://127.0.0.1:3000/api/v1/health
```

- `GET /api/v1/health` returns 200 when MongoDB answers a ping within two seconds. A disconnected database or failed ping returns 503. The driver can reconnect after an outage.
- `HEAD` performs the same check without a response body. `OPTIONS` returns 204 for preflight and skips the database check. Unapproved origins receive no `Access-Control-Allow-Origin` header. Other methods return 405 on this route for well-formed requests.
- JSON responses include `success`, `requestId`, and either `data` or `error`. Match `X-Request-ID` to the JSON request log. The endpoint requires no personal data, credentials, or request body.
- To check recovery, use an isolated development database. After a successful check, stop that database, verify 503, restart it and poll for 200. Keep the API running throughout.
- The process allows 120 requests per client IP per minute, including probes. Additional requests return 429 with `Retry-After`. JSON parsing is limited to 64 KiB and rejects compressed bodies.

## Employee authentication API

All routes below use the prefix `/api/v1/auth`. Use HTTPS outside loopback. Send JSON with `Content-Type: application/json` for requests with a body. All body fields listed below are required strings. Extra fields are rejected. Do not pass credentials or personal information in query strings.

| Method and path | Body or header | Success |
| --- | --- | --- |
| `POST /register` | `employeeId`, `fullName`, `mobile` | 202, sends a registration OTP and returns a challenge. No employee exists until verification succeeds. |
| `POST /login` | `mobile` | 202, sends a login OTP for an eligible employee and returns a challenge. |
| `POST /send-otp` | `challengeId` | 202, resends for a live challenge after cooldown. Replace the old challenge ID with the returned one. |
| `POST /verify-otp` | `challengeId`, `otp` | 200, completes registration or login and returns the employee profile and token pair. |
| `POST /refresh` | `refreshToken` | 200, atomically replaces the previous refresh token and returns a new pair. |
| `POST /logout` | Bearer access token, no body | 200, revokes the current session and returns `loggedOut` set to true. |
| `GET /me` | Bearer access token, no body | 200, returns the authenticated employee profile. |

### Inputs and responses

- Employee IDs use 1–64 ASCII letters, digits, dots, hyphens or underscores, starting with a letter or digit. IDs are trimmed and stored uppercase. Full names accept Unicode letters and marks, spaces, dots, apostrophes and hyphens, up to 120 characters.
- Indian mobile numbers must contain 10 digits starting with 6–9, optionally prefixed with `91` or `+91`. Storage uses `+91` and the 10 digits. Both employee ID and mobile number have unique database indexes.
- A challenge contains `challengeId` (UUID v4), `expiresAt` (UTC), and `resendAfterSeconds`. Keep it private. Pass the actual 4–8 digit SMS code as a string to preserve leading zeros. The server retains a provider session reference, never the OTP.
- For register, login and resend, send an optional fresh UUID v4 in `Idempotency-Key`. Retry the same operation with that key and the same payload to retrieve its current live challenge. Once replaced, that challenge is no longer available. Concurrent sends are subject to cooldown.
- Each token pair contains `tokenType`, `accessToken`, `refreshToken`, `expiresIn` and `refreshExpiresIn`. Lifetimes are in seconds. Verification also returns `employee`. A profile contains `employeeId`, `fullName`, `mobile`, `mobileVerifiedAt`, `role` and `status`.
- Send the access token in the `Authorization` header with the `Bearer` scheme. Store tokens in protected device storage. Access lasts at most 15 minutes. Refresh rotation preserves the session's original 30-day deadline. Serialize refresh calls and replace both tokens together. Reuse of a previously rotated refresh token revokes that session. After a lost refresh response, sign in again.
- Registration creates an `EXECUTIVE` with `PENDING_APPROVAL`. Pending and active executives can sign in and view their own profile. Suspended or rejected employees cannot sign in or use an existing session. There is no privilege selection, roster check, admin sign-in, duty access or employee approval endpoint in this phase.

### Errors and limits

Success responses contain `success: true`, `data`, and `requestId`. Errors contain `success: false`, `error.code`, `error.message`, and `requestId`.

| HTTP status | Meaning |
| --- | --- |
| 400 / 415 | Invalid fields, malformed JSON or unsupported content type. |
| 401 | Ineligible sign-in, invalid or consumed challenge, incorrect OTP, or invalid or expired session. |
| 403 | Self-registration disabled or insufficient role. |
| 409 | Employee ID or mobile conflict, or retry of an inactive or pending request. |
| 429 | OTP cooldown or rate limit exceeded. |
| 503 | Required credentials missing, provider failure or database unavailable. |

OTP validity is at most five minutes and may end earlier at the provider. Each challenge allows five verification attempts. Sending is limited to once per 60 seconds and five times per mobile number in a rolling hour, including provider failures. One challenge per mobile number is current. MongoDB expires the rate-limit record one hour after the latest send. Within each 15-minute window the process allows ten combined register, login and resend requests, 30 verification requests and 60 refresh requests per client IP.

### Verify with an authorised employee

1. Set the private credentials, confirm the registration policy and restart. Verify the health route. Confirm the recipient has authorised SMS delivery. Live OTPs can incur charges.
2. Use a real unregistered employee's information at `/register`. Save the challenge ID. If needed, use `/send-otp` after the cooldown. Submit only the latest ID and the received code to `/verify-otp`.
3. Use the access token at `/me`. Rotate once at `/refresh` and use the new access token at `/logout`. Confirm `/me` now returns 401.
4. Use `/login` and `/verify-otp` for a new session. To check reuse handling on this authorised test session, rotate once, then submit the previous refresh token. Expect 401 and confirm the new session tokens also fail.

The integration uses [2Factor's AUTOGEN and verification flow](https://dial2verify.com/corp/support-system/tkt/knowledgebase.php?article=19) with an [optional approved SMS template](https://dial2verify.com/corp/support-system/tkt/knowledgebase.php?article=21). Keep HTTP tracing and proxy logging of outbound provider URLs disabled because the provider requires credentials in the path. Session rotation follows the reuse detection approach in [RFC 9700 section 4.14](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14).

## Linux VPS

1. Run the service under a dedicated unprivileged account. Keep MongoDB private, enable authentication and use a restricted service identity. Use TLS for database traffic across hosts. Protect the environment file with mode 0600.
2. Set `NODE_ENV=production` and `TRUST_PROXY=true` for local Nginx. Configure the approved hostname, certificate and renewal in Nginx. Use the following location inside the HTTPS server block with the default port. It retains the API prefix, replaces untrusted forwarding headers and avoids logging request URLs in the access log.

```nginx
location /api/v1/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header Forwarded "";
    client_max_body_size 64k;
    access_log off;
}
```

3. Run `nginx -t` before reloading Nginx. Restrict public API traffic to HTTPS. Review proxy error logs for sensitive URL handling.
4. Start one PM2 process from the project directory. The rate limiter is process-local and resets on restart. Allow the server ten seconds to drain on SIGINT or SIGTERM.

```sh
pm2 start src/server.js --name zeera-field --kill-timeout 12000 --restart-delay 5000
pm2 save
```

5. Configure PM2 startup for the service account. Repeat the health check locally and over the approved HTTPS hostname. Monitor 503 responses and process restarts.
