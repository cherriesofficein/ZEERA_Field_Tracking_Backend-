# Zeera admin approval and ID card API

Base URL: https://<render-service>.onrender.com/api/v1
Local: http://localhost:3000/api/v1

All admin requests require Authorization: Bearer <ADMIN_API_KEY>.
The key is generated privately in the local .env. Copy it to the Render service environment and the existing admin portal's server environment. The browser must call its own authenticated admin backend, which checks the administrator's permission and forwards the request with this key. Never embed the key in frontend JavaScript or mobile code.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | /admin/registrations?status=pending&page=1&limit=20 | List registrations |
| GET | /admin/registrations/:id | Get registration details |
| GET | /admin/registrations/:id/selfie | Get private selfie (image/jpeg) |
| POST | /admin/registrations/:id/approve | Approve and generate executive ID and QR reference |
| POST | /admin/registrations/:id/reject | Reject application |
| POST | /admin/registrations/:id/correction | Request corrections |
| GET | /admin/executives/:id/card | Download company ID PDF |

Registration :id is the MongoDB id returned as data.items[].id from list. The card route :id is the executive_id returned by approval.

## 1. List applications
GET /admin/registrations?status=pending&page=1&limit=20
No body. Status is optional (pending, approved, correction_required, rejected). Page defaults to 1, limit to 20, maximum 100.
200 response data contains items, page, limit, total.
Each item contains id, full_name, mobile_number, email, application_reference, status, executive_id, approved_at, correction_fields, correction_reason, createdAt, updatedAt.

## 2. View application and selfie
GET /admin/registrations/<id>
No body. Returns 200 with data containing the same fields as a list item.
GET /admin/registrations/<id>/selfie
No body. Returns JPEG bytes. The admin backend can proxy the image to the authorized browser. The original Cloudinary asset remains private.

## 3. Approve application
POST /admin/registrations/<id>/approve
No body required.
200 response data includes the registration metadata with status approved, executive_id (e.g. ZFE000001) and approved_at.
The system creates an ACTIVE executive record, stores the approved enrolment portrait reference, issues a random opaque QR reference and atomically updates registration status. Retrying the same approval returns the original executive ID.
Requires MongoDB replica set transactions (MongoDB Atlas supports transactions). The administrator must check company roster eligibility and selfie before approving.

## 4. Reject application
POST /admin/registrations/<id>/reject
Content-Type: application/json
{
  "reason": "<review reason>"
}
200 response data.status is rejected. The reason is stored in correction_reason for the admin record. Only pending applications may be rejected.

## 5. Request correction
POST /admin/registrations/<id>/correction
Content-Type: application/json
{
  "reason": "<specific correction instructions>",
  "fields": ["selfie"]
}
Allowed fields: full_name, mobile_number, email, selfie. Returns 200 with correction_required. The public registration-status endpoint exposes the correction instructions to the authorized applicant. Correction submission is not implemented yet.

## 6. Download ID card
GET /admin/executives/<executive_id>/card
No body. Returns application/pdf with attachment filename <executive_id>.pdf. Use Postman Send and Download or have the admin backend stream the bytes to the authenticated portal. The PDF is a wallet-sized card with name, executive ID, designation, approved selfie, company name and QR. Re-download preserves the QR reference. The design uses a text ZEERA wordmark until a company logo is supplied. Biometric login is still pending.

## Errors
400 INVALID_INPUT — invalid ID, query or request body.
401 UNAUTHORIZED — missing or invalid admin credential.
404 NOT_FOUND / CARD_NOT_FOUND — missing record or active card.
409 APPROVAL_CONFLICT / EMPLOYEE_CONFLICT — incompatible status or existing employee.
503 ADMIN_UNAVAILABLE / SELFIE_STORAGE_UNCONFIGURED / SELFIE_UNAVAILABLE — unavailable service or credentials.

All JSON successes use {success:true,data:{...},requestId:"..."}; errors use {success:false,error:{code,message},requestId:"..."}.
Existing registration endpoints and payloads are documented in API_DOCUMENTATION.md. After deploying, test with a real pending registration approved by an authorized administrator.
