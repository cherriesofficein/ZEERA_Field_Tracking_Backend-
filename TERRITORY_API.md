# Territory and PIN assignment API

Use the Node backend base URL ending in `/api/v1`. Admin requests go through the authenticated admin portal server with `Authorization: Bearer <ADMIN_API_KEY>`. The portal supplies its authenticated administrator's ID as `assigned_by`. The service key stays on the server. Mobile requests use the executive's login access token.

## Admin portal endpoints

| Method | Path | Input and result |
|---|---|---|
| GET | /admin/territories | Optional `pin` prefix, `active=true\|false`, `page`, `limit`. Returns paginated territories. |
| POST | /admin/territories | Creates a unique territory for one PIN. Returns 201. |
| PATCH | /admin/territories/:id | Updates name, city, active or boundary. PIN is immutable. Set boundary to null to remove it. |
| GET | /admin/assignments | Optional `territory_id`, `executive_id` (MongoDB IDs), `page`, `limit`. Returns current, future and historical rows, with executive and territory details. |
| POST | /admin/assignments | Assigns one or more active territories to an approved executive in a single transaction. Returns 201 and an array of assignments. |
| POST | /admin/assignments/:id/end | Ends a live assignment now, or cancels a future assignment. Already ended, expired or cancelled rows are returned unchanged. No request body. |
| GET | /admin/registrations?status=approved | Existing endpoint to populate the executive picker. Use each row's public `executive_id` in the assignment request. |

Use the returned MongoDB `_id` as the territory or assignment route ID. Lists default to page 1 and 20 rows, maximum 100 rows per page. Assignment history returns populated `executive_id` and `territory_id` objects.

### Create territory

```json
{
  "pin": "700001",
  "name": "Central Kolkata",
  "city": "Kolkata",
  "active": true
}
```

PIN is a six-digit Indian PIN with a nonzero first digit. Optional `boundary` accepts a GeoJSON Polygon with closed rings and longitude-first coordinates. It is stored as reference data. A PIN does not establish a precise geofence.

### Assign territories

```json
{
  "executive_id": "ZFE000001",
  "territory_ids": ["<territory MongoDB _id>", "<second territory MongoDB _id>"],
  "valid_from": "2027-01-01T00:00:00+05:30",
  "valid_to": null,
  "assigned_by": "<authenticated portal administrator ID>"
}
```

Send one to 25 unique territory IDs. Timestamps require an ISO 8601 offset or UTC suffix. The start is inclusive and the end is exclusive. Null end means open-ended. Sharing defaults to off. Set `ALLOW_SHARED_TERRITORIES=true` in the Node service environment only if different executives may work the same PIN concurrently. Overlap for the same executive and territory always returns 409. Adjacent windows are allowed.

Stored assignment statuses are `assigned`, `ended` and `cancelled`. For history UI, derive scheduled or expired from the dates even when the stored status is assigned. Deactivation hides all current assignments for the PIN and prevents new assignments. Reactivation restores availability for any assignments still within their window. Ending or cancelling preserves the row and its ID.

## Executive mobile endpoint

GET `/mobile/territories` with `Authorization: Bearer <accessToken>`. No request body. Response data contains `assignments` and `duty_available`. Each current assignment includes its `_id`, date window and populated `territory` (PIN, name, city, active, optional boundary). Scheduled, expired, ended, cancelled and inactive territories are excluded.

Use `duty_available` for the mobile button. When the duty-start API is built, call `requireDutyAssignment(employeeObjectId, territoryObjectId)` on the server before opening duty. Store the returned assignment ID on duty and future visit records so those historical records keep their original assignment reference. This repository currently has no duty-start or visit routes.

## Responses and deployment

JSON responses use `{ success, data, requestId }` or `{ success: false, error: { code, message }, requestId }`. Typical errors are 400 INVALID_INPUT, 401 UNAUTHORIZED, 404 NOT_FOUND, 409 PIN_EXISTS, TERRITORY_UNAVAILABLE, EXECUTIVE_UNAVAILABLE or ASSIGNMENT_OVERLAP. The duty guard rejects an unavailable assignment with 403 TERRITORY_NOT_ASSIGNED.

Deploy the updated Node service. MongoDB must support transactions, as it already does for registration approval on Atlas. Startup creates indexes for both new collections. The Python face service needs no changes.
