# Restaurant leads and visits API

Use `https://<backend-host>/api/v1` as the base URL. Send JSON request bodies with `Content-Type: application/json`. Admin endpoints require the existing admin bearer credential through the admin portal server. Mobile endpoints require the executive's login access token. Successful responses contain `success`, `data` and `requestId`.

## Admin portal

| Method and path | Request and purpose |
| --- | --- |
| GET /admin/leads | Search with optional `q`, `stage`, `pin`, `executive_id`, `limit` and `after`. |
| POST /admin/leads | Create a lead using the payload below. |
| PATCH /admin/leads/:id | Send fields to change and a required `reason`. Reassign using `assigned_executive_id`. Open follow-ups move to the new owner. |
| GET /admin/leads/:id/visits | Visit history with original remarks and appended corrections. Optional `limit` and `after`. |
| POST /admin/leads/:id/visits/:visitId/corrections | Send `reason`, corrected `remarks` and optional `outcome`. |
| GET /admin/leads/:id/duplicates | Find leads with matching normalized phone, name or address. Optional `limit` and `after`. |
| POST /admin/leads/:id/duplicate-review | Send `related_lead_id`, `decision` and `reason`. Decisions are `CONFIRMED_DUPLICATE` and `DISTINCT`. Review decisions are saved for the selected lead and neither decision merges records. |
| GET /admin/followups | Calendar with required `from` and `to`, plus optional `owner_id`, `status`, `page` and `limit`. |
| PATCH /admin/followups/:id | Send `{"status":"COMPLETED"}` or `{"status":"CANCELLED"}`. |

Lead payload (replace IDs and example contact details with your own).

```json
{
  "name": "Example Restaurant",
  "contact_name": "Restaurant manager",
  "normalized_phone": "+919000000000",
  "address": "12 Example Road",
  "pin": "700001",
  "assigned_executive_id": "{{executive_id}}",
  "stage": "NEW"
}
```

The portal's executive selector uses the MongoDB employee ID for `assigned_executive_id`. `partner_id` is an optional external MongoDB-style identifier. Linking it does not change the lead's stage. Valid stages are `NEW`, `CONTACTED`, `INTERESTED`, `FOLLOW_UP`, `DOCUMENTS_PENDING` and `NOT_INTERESTED`. Admin edits capture before and after values and a reason. The shared admin credential identifies the portal integration in audit records. It does not identify individual operators.

## Executive app

| Method and path | Request and purpose |
| --- | --- |
| GET /mobile/leads | List assigned leads. Optional `q`, `stage`, `pin`, `limit` and `after`. |
| POST /mobile/leads | Use the lead payload without `assigned_executive_id`. The server assigns the signed-in executive. |
| GET /mobile/leads/:id/visits | Read the executive's own visits for a currently assigned lead. Optional `limit` and `after`. |
| POST /mobile/visits | Record an outcome and remarks during duty using the payload below. |
| POST /mobile/followups | Send `lead_id` and a future `due_at`. |
| GET /mobile/followups | List the executive's calendar. Required `from` and `to`. Optional `status`, `page` and `limit`. |
| PATCH /mobile/followups/:id | Complete or cancel an owned open follow-up using the admin status payload above. |

```json
{
  "lead_id": "{{lead_id}}",
  "duty_id": "{{duty_id}}",
  "event_id": "{{visit_event_uuid}}",
  "checkin_at": "{{checkin_iso_time}}",
  "remarks": "Manager requested a follow-up next week.",
  "outcome": "INTERESTED"
}
```

Generate and persist a UUID v4 once per visit. Persist the original timestamp and body alongside it in the offline queue. The first successful upload returns HTTP 201 with `data.visit` and `data.replayed: false`. An identical retry returns HTTP 200 with `data.replayed: true`. Reusing the ID with a changed payload returns HTTP 409. A first upload after duty ends can succeed when the original timestamp falls inside the recorded duty and assignment intervals and the lead is still assigned to the executive with the same PIN. A requested stop time earlier than a recorded visit returns `STOP_BEFORE_VISIT`. Submit the effective stop time at or after that visit. The backend checks duty ownership, the timestamp and PIN. This endpoint does not independently verify GPS presence.

```json
{
  "lead_id": "{{lead_id}}",
  "due_at": "{{future_iso_time}}"
}
```

Use ISO 8601 timestamps with a timezone for check-ins and calendars. Calendar ranges are start-inclusive, end-exclusive and limited to 93 days. Calendar status values are `OPEN`, `COMPLETED`, and `CANCELLED`. For cursor pagination send `data.next_cursor` as the next request's `after`.

## Postman verification

1. Create an assigned lead as admin and confirm the executive sees it in `GET /mobile/leads`. Create a second lead with the same phone and check the admin duplicate list. Submit a review and confirm both lead records remain.
2. Start duty with the existing duty endpoint for the lead's PIN. Submit a visit with that duty ID and a current timestamp. Repeat the identical request and confirm the same visit ID. Change the remarks while retaining the event ID and confirm HTTP 409.
3. Try the visit with a different executive's duty ID and confirm HTTP 404. Add an admin correction and confirm that the original remarks and correction both appear in visit history.
4. Create a follow-up, query a calendar range that includes it, then reassign the lead. Confirm the open follow-up appears for the new owner and the visit retains the original executive, duty and assignment.
5. Retry a duty stop with an effective time before a saved visit and verify HTTP 409. Submit a valid stop time and confirm an offline visit bearing a timestamp after duty ended is rejected.

MongoDB initializes indexes for `restaurant_leads`, `visits`, `followups` and `leadaudits` at startup. Transactional writes require the existing MongoDB replica set configuration. This module adds no environment variables.
