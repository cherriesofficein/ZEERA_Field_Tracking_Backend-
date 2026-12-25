# Zeera live location and route history

Use the Node backend base URL ending in `/api/v1`. Deploy the updated Node service against transaction-capable MongoDB. Startup creates the location and latest-position indexes. The Python face service needs no changes.

## Mobile app integration

Send `Authorization: Bearer <executive access token>` on each request. Use JSON for POST requests.

| Method | Path | When to call |
|---|---|---|
| POST | /mobile/duty/eligibility | Check the current PIN and assignment before enabling Start Duty. |
| POST | /mobile/duty/start | Start duty with a fresh location and a UUID v4 Idempotency-Key. Save `data._id` as the duty ID. |
| POST | /mobile/locations/batch | Upload fixes captured during this duty only. |
| POST | /mobile/duty/:id/stop | Stop duty and clear its live marker. Use the recorded stop time after an offline stop. |

The location eligibility and start payloads are in [DUTY_API.md](DUTY_API.md).

### Upload a GPS batch

```json
{
  "duty_id": "<duty MongoDB ID>",
  "points": [
    {
      "event_id": "<UUID v4>",
      "captured_at": "<ISO 8601 observation timestamp>",
      "latitude": 22.5726,
      "longitude": 88.3639,
      "accuracy_m": 25
    }
  ]
}
```

Send 1–50 fixes with unique IDs in each batch. Generate and persist the ID when capturing a fix. Reuse the same ID on retries. The backend accepts coordinates in valid latitude and longitude ranges, accuracy above zero and at most 100 m, and capture times from the duty start through the server's upload time. Keep the device clock synchronized. The executive is derived from the access token. A batch with an invalid new fix is rejected as a whole. Split the queue into smaller batches if an individual fix needs to be discarded.

HTTP 200 returns `data: { accepted, duplicates }`. Only newer fixes move the live marker. An ended duty can acknowledge already-stored duplicates. It cannot accept new fixes.

### Stop duty

Stop the device watcher **immediately** when the executive taps Stop Duty, signs out, or loses the active duty/session. Use a visible on-duty tracking indicator. Start collecting only after the start API confirms active duty. For foreground tracking, use OS foreground location permission and stop watching when the app is no longer active. Background collection would need separate user permission and client implementation.

```json
{
  "ended_at": "<ISO 8601 timestamp when tracking stopped>"
}
```

Record the stop time once, including when offline. When connectivity returns, upload any queued **pre-stop** batches first while that duty is active, then send the stop request. Once a duty is ended, discard unsent fixes for that duty. Do not carry them into the next duty. A request without ended_at uses server time. A repeated request returns the existing stop, or moves it earlier if it supplies a valid earlier time. The backend removes fixes captured after that time and clears only the stopped duty's marker. HTTP 200 returns `data: { _id, status, started_at, ended_at }`.

Suggested capture interval is 30–60 seconds while moving. Queue only authorized on-duty fixes. Pause on authentication or duty errors and avoid retry loops.

## Admin portal integration

The authenticated portal server must apply its administrator access rules and send `Authorization: Bearer <ADMIN_API_KEY>` to the Node backend. Keep the key off browser JavaScript and out of URLs. Use the portal server to proxy snapshots, history, and the event stream. The current backend admin key grants access to all executives. Server-side query filters are available to scope a view. The portal must enforce its own team-level access if applicable.

| Method | Path | Result |
|---|---|---|
| GET | /admin/locations/live | Current duty executives and their latest fixes |
| GET | /admin/locations/events | SSE `locations` snapshots for the same filtered page |
| GET | /admin/duty | Historical and current duties for the history picker |
| GET | /admin/duty/:id/route | Captured fixes for the selected duty |

**Live list.** Optional `executive_id` is the employee's MongoDB ID. `limit` defaults to 100 and allows up to 250. Cursor `after` takes `next_after` from the previous page. Each item includes duty ID, employee database ID, executive code (`employeeId`), name, assigned `pin`, `last_fix_at`, `location`, `accuracy_m`, and `status`. Coordinates are GeoJSON `[longitude, latitude]`. Status is `online`, `stale`, or `no_fix`. Online means a recent GPS fix. Stale defaults to 120 seconds from capture. Configure `LOCATION_STALE_SECONDS` on the Node service (30–3600). Keep no-fix executives in the list without placing a marker.

**SSE.** Use the same filters as the live list. The event payload is the same `data` object, shaped as `{ items, next_after }`. Apply each snapshot by replacing its page. Dropped items clear their map markers. The server sends a snapshot on connection and then about every 10 seconds, including stale and removal updates. Reconnect with backoff when disconnected. Streams rotate after five minutes and are capped at 10 per backend instance. Fall back to polling the live API if your portal cannot proxy SSE.

**Duty history.** Optional `executive_id` filters by employee MongoDB ID. `from` is inclusive and `to` is exclusive, both ISO timestamps with offsets, filtering on duty start time. Sort is newest first. `limit` defaults to 50, maximum 100. Continue with `after=<next_after>` using the same filters. Select an item's `_id` to load its route.

**Route.** Optional `from` inclusive and `to` exclusive filter captured timestamps. `limit` defaults to 250, maximum 500. Send `after=<next_after>` for the next page with the same filters. Response data includes `duty`, `points`, and `next_after`. Points are sorted by observation time. Plot captured fixes only. Keep gaps visible and never draw a road or interpolate missing positions. Reload from the first page if a delayed stop invalidates a cursor.

## Errors and verification

JSON responses use `{ success, data, requestId }`. Errors include `error.code`. Use the error code to decide whether to adjust the payload, sign in again, or pause tracking.

| HTTP | Codes |
|---|---|
| 400 | INVALID_INPUT, LOCATION_OUTSIDE_DUTY, INVALID_STOP_TIME, INVALID_DUTY_CURSOR, INVALID_ROUTE_CURSOR |
| 401 | UNAUTHORIZED |
| 404 | DUTY_NOT_FOUND, including another executive?s duty |
| 409 | DUTY_NOT_ACTIVE, LOCATION_EVENT_CONFLICT |
| 429 | RATE_LIMITED |
| 503 | LOCATION_STREAM_BUSY |

Verify that an off-duty executive cannot upload new points, the same event ID never inserts twice, an older fix cannot move the marker backward, a delayed stop removes post-stop fixes, and the portal shows stale and removed markers. Confirm the device stops collection when duty ends. This is device-reported GPS and does not prove physical presence.
