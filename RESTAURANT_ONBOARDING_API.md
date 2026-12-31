# Restaurant onboarding API

Base path is `/api/v1`. Mobile endpoints use the executive access token. Admin endpoints use the existing admin integration bearer key through the portal server. JSON requests use `Content-Type: application/json`. Responses contain `success`, `data` and `requestId`.

## Executive app

For the **Record visit** form, use the existing `POST /api/v1/mobile/visits` on **Save visit**. When the executive selects **Onboarding Complete**, the regular visit payload creates an admin review entry:

```json
{
  "lead_id": "{{lead_id}}",
  "duty_id": "{{duty_id}}",
  "event_id": "{{uuid_v4}}",
  "checkin_at": "{{iso_timestamp}}",
  "visit_status": "ONBORDIN_COMPLETE",
  "remarks": "Onboarding completed."
}
```

The save records the visit and creates the onboarding claim in a single transaction. Read `data.onboarding.id` for the onboarding ID. The Save Visit response uses `data.status: "onbording_complete"` for the visit completion. The admin queue tracks approval separately and reports `approval_source: "ADMIN"` for new admin-managed records. This path needs no partner application reference. Visits already linked to a partner-managed onboarding continue using that record. Clients that still send `application_ref` use partner verification. Retrying the same saved visit returns the original receipt in the current response format. Leads saved before this change can enter the queue when the executive records a new completion visit.

`POST /mobile/onboardings/link`

```json
{"lead_id":"{{lead_id}}","application_ref":"{{partner_application_ref}}"}
```

Use this request as the existing lead's **Save** action when the executive selects **Onboarding Complete**. Include the verified partner application reference in that form. A new verified link creates the claim and sets the lead stage to `ONBORDIN_COMPLETE` in one transaction. The Save response returns `data.status: "onbording_complete"` and `data.onboarding_status: "SUBMITTED"`. Use `onboarding_status` to show **Waiting for Admin Approval**. A successful save does not approve the onboarding or award commission.

The lead must belong to the signed-in executive. The response includes the onboarding `id`, `claim_id`, `status`, `attribution_status`, `correction_reason`, and `lead_stage`. Repeating the same link returns the existing claim and current lead stage. A competing claim sets attribution to `DISPUTED` before approval. `GET /mobile/onboardings?limit=25&after={{cursor}}` lists the signed-in executive's claims and application status.

## Admin portal

| Endpoint | Purpose |
| --- | --- |
| GET /admin/onboardings | Review queue. Optional filters are status, executive_id, after and limit. |
| GET /admin/onboardings/:id/claims | List eligible claim records for the selected onboarding. Supports after and limit. |
| GET /admin/onboardings/:id/history | Read review, link and partner-event records. Supports after and limit. |
| POST /admin/onboardings/:id/review | Resolve attribution or request a correction. |

Open the commission form from `GET /admin/onboardings?status=SUBMITTED`. For `approval_source: ADMIN`, enable **Approve & Save** and **Reject** without waiting for partner approval. For partner-managed records, the existing partner approval requirement applies. Use the onboarding record ID in the review URL. To reject an admin-managed record, send `{"decision":"REJECT","reason":"Documents could not be verified."}`. Rejection records the reason and creates no commission.

```json
{"decision":"CONFIRM_ATTRIBUTION","claim_id":"{{claim_id}}","reason":"Verified original executive attribution."}
```

The other review decisions are `MARK_DISPUTED` and `REQUEST_CORRECTION`. Send only `decision` and `reason` for either. Use `data.next_cursor` as `after` to fetch another page. Admin confirmation cannot change partner approval status. Once credited, review is final. Contact the operations team for any subsequent reversal.

## Restaurant backend integration

Configure these variables on the **field backend**.

| Variable | Purpose |
| --- | --- |
| PARTNER_LOOKUP_URL | Complete HTTPS URL of the restaurant backend's application lookup endpoint. |
| PARTNER_LOOKUP_TOKEN | Private bearer credential accepted by the lookup endpoint. |
| PARTNER_WEBHOOK_SECRET | Shared hex-encoded signing secret, 64 to 128 hexadecimal characters. Use the same key on the restaurant server. |

The field backend sends a bearer-authenticated GET to the lookup URL with `application_ref` as a query parameter. The restaurant backend should return HTTP 404 for unknown references and return this JSON shape for a verified application.

```json
{
  "application_ref": "APP-1234",
  "partner_id": "507f1f77bcf86cd799439011",
  "restaurant_phone": "+919000000000"
}
```

The restaurant backend must provide a canonical 24-character partner ID. The field backend checks an existing lead partner ID first. Without one, the restaurant phone must match the lead's normalized phone. The lookup API and webhook sender must be implemented or adapted in the separate restaurant backend. Missing credentials keep the corresponding operation unavailable.

### Signed webhook

`POST /integrations/partner/onboarding-events`

```json
{
  "source_event_id": "partner-event-123",
  "partner_id": "507f1f77bcf86cd799439011",
  "application_ref": "APP-1234",
  "status": "APPROVED",
  "occurred_at": "{{iso_timestamp}}"
}
```

Use `status: REJECTED` with a required `reason` for a rejection. Use a new event ID and later occurrence timestamp when the partner changes status. The restaurant server supplies `X-Partner-Timestamp` as Unix seconds and `X-Partner-Signature` as the hex HMAC-SHA256 of the timestamp, one dot, and the exact UTF-8 request bytes. Decode the hex secret into bytes before using it as the HMAC key.

```javascript
const raw = JSON.stringify(event);
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = createHmac('sha256', Buffer.from(secret, 'hex'))
  .update(timestamp + '.').update(raw).digest('hex');
```

Send `raw` as the body. Each retry must retain the exact body and source event ID and use a fresh timestamp and signature. The signing timestamp is accepted within five minutes. A retry with a previously accepted body returns HTTP 200 and `data.replayed: true`. Reusing its ID with different bytes returns HTTP 409. If the event arrives before the link exists, retry after receiving `APPLICATION_NOT_LINKED`. Subsequent applications with a different reference for an already linked partner require manual review outside this workflow.

## Commission and verification

The field backend creates a commission only when an admin explicitly approves a selected claim. For admin-managed records, the admin is the final approver. For partner-managed records, partner approval must be present first. Admin-managed records use the known partner identity when available and otherwise use the lead identity to prevent repeat credit. MongoDB replica-set transactions and unique indexes enforce atomic approval and replay handling.

Send the following JSON to `POST /api/v1/admin/onboardings/:id/review` for **Approve & Save**:

```json
{"decision":"APPROVE","claim_id":"{{claim_id}}","executive_name":"{{executive_name}}","restaurant_name":"{{restaurant_name}}","commission_month":"2026-12","commission_amount_paise":50000,"remarks":"Documents verified."}
```

The month uses YYYY-MM and the amount is a positive integer in paise. Remarks, `executive_name`, and `restaurant_name` are optional. The claims endpoint returns both names for display. At approval, the backend saves the names from the employee and lead records linked to the selected claim. HTTP 200 returns the approved record and `data.commission` with the saved names, month, and amount. Repeat the same approval to get the saved result. Changing the approval after it is saved returns HTTP 409. The credited executive can read the same fields in `data.items[].commission` from `GET /api/v1/mobile/onboardings`. Older commission records return null for names that were not stored.

1. Link an approved executive's assigned lead to a verified application. Confirm the record is submitted and has no commission event.
2. Create a competing claim before approval. Confirm attribution becomes disputed.
3. Deliver a signed partner approval, then submit the admin APPROVE payload with the correct claim, month and amount. Verify the approved status and one commission event.
4. Retry the same partner event. Confirm the response reports a replay and the commission count is still one.
5. Test a separate rejected application. Confirm the executive sees the reason and no new commission event is created.

The admin claims response includes an executive_image_path for each claim when the executive has a registration. The approval response includes the same field in data.commission. The admin portal server fetches this path using its existing bearer credential. It returns the private registration selfie as JPEG. The image path is null when there is no registration. The mobile commission response does not include this admin-only image path.

The admin claims and approval responses also return `restaurant_image_path` when the selected lead has an uploaded image. Fetch this path through the admin portal server with the same bearer credential. A lead without an image returns null. The approval request does not include image data.

## Mobile commission summary

GET /api/v1/mobile/commissions

Send Authorization: Bearer {{access_token}}. There is no request body. Optional query parameters are limit (default 25, maximum 100) and after (the previous response's data.next_cursor). The endpoint uses the signed-in executive's identity.

Each data.items entry includes lead_id, onboarding_id, restaurant_name, executive_name, commission_month, commission_amount_paise, and credited_at. data.total_commission_paise is the total across all pages, data.commission_count is the number of commission records, and data.currency is INR. Divide paise by 100 to display rupees. A historical record without an amount returns a null amount, is excluded from the sum, and contributes to data.missing_amount_count. An executive with no commission records gets an empty list and zero totals.

### Monthly statement and payment history

GET /api/v1/mobile/commissions?month=2026-12&limit=25

The request uses the executive bearer token and has an empty body. The optional month uses YYYY-MM. Without month the endpoint returns the all-time view. The summary includes net_earned_paise, paid_paise, outstanding_paise, overpaid_paise, approved_count, pending_count, rejected_count, and reversal_count. It covers the full selection even when either list is paginated. Approved counts admin-credited restaurants whose commission has not been reversed. Pending counts assigned leads at DOCUMENTS_PENDING and onboarding records awaiting admin approval (SUBMITTED). The same lead counts once. In a monthly view, submitted onboardings use the submission date. Rejected counts onboardings explicitly rejected by the admin. The optional month uses the lead stage date for pending (last update for legacy leads without a stage date) and the admin decision date for rejected, in Asia/Kolkata. Commissions and their payments and reversals are assigned to the commission month. An entry without a stored month is visible in the all-time view.

Use data.items for commission history. Each item has status EARNED or REVERSED, and paid_paise, outstanding_paise, reversed_paise and reversed_at. For the earning card use data.summary.net_earned_paise. The existing total_commission_paise field represents gross credits before reversals. Payment history is in data.payment_history.items, with the amount, reference, recorded time and status PAID. Pass next_cursor as after for commission history, and payment_history.next_cursor as payment_after for payments.

Payment and reversal fields reflect existing recorded transactions. If none exist, payment history is empty and the paid and reversal totals are zero.
