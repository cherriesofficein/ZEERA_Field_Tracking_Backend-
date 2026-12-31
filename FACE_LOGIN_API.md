# Self-hosted face verification

The Node.js backend calls a separate Python service to compare the approved Cloudinary selfie with a camera capture. The CPU-only service uses OpenCV YuNet face detection, SFace face matching and two MiniFASNet ONNX passive anti-spoofing models. TensorFlow, PyTorch and DeepFace are removed. No selfie is stored by the Python service. The approved Cloudinary portrait is preserved.

## Deployment
Deploy the repository's face-verification directory as a separate Python web service. Use Python 3.12, build command pip install -r requirements.txt, and start command python server.py. The first startup binds PORT while downloading and verifying approximately 40 MiB of model weights. The service reports ready after loading the models. No TensorFlow or PyTorch is required. Use Clear build cache & deploy to remove old dependencies. Use a persistent model cache if the host supports it. Health check path /health. HTTP 200 reports starting, ok or failed. The authenticated /ready endpoint returns 200 only after models have loaded. Node checks readiness and matching credentials before issuing a selfie upload session.

Configure FACE_SERVICE_KEY in the Python service using the same private key generated in the Node project's .env. Configure Node Render variables FACE_SERVICE_URL as the HTTPS Python service origin (without /verify), FACE_SERVICE_KEY as the same key, and strong, independent JWT_ACCESS_SECRET and JWT_REFRESH_SECRET. No key belongs in the frontend. Keep Python service traffic restricted to the backend where possible.

Models and their training data have separate license requirements. Review them before commercial deployment. Validate accuracy and presentation-attack resistance with authorized participants before use in production. Passive anti-spoofing on a single uploaded photo does not authenticate the camera or guarantee freshness; a copied or altered photo may evade it. Use the pilot only with this limitation understood. For stronger production protection use a trusted camera SDK or independently validated challenge-based liveness. Model sources: https://github.com/opencv/opencv_zoo and https://github.com/yakhyo/face-anti-spoofing (ONNX exports of https://github.com/minivision-ai/Silent-Face-Anti-Spoofing). The upstream per-model license and training-data terms must be reviewed. Pilot thresholds are cosine similarity >= 0.50 and real-class probability >= 0.90 on both anti-spoofing models; calibrate using authorized representative captures. Exact model SHA-256 values are pinned in engine.py. The existing approved portraits and HTTP API remain compatible.

## Mobile API
POST /api/v1/auth/login/card (JSON)
{"card_reference":"<opaque QR value>"}

200 data: challenge_id, expires_at, verification_status (not_configured, credentials_rejected, not_ready or ready), liveness_session (null unless ready, otherwise {method:"selfie_upload",challenge_id:"<value>"}). No dashboard token at card scan step.

POST /api/v1/auth/login (multipart/form-data)
- challenge_id (Text): challenge_id from card response
- selfie (File): a newly captured JPEG or PNG, maximum 5 MiB.

Capture from camera, never gallery. The backend checks the card and approved employee, consumes the challenge once, requests server-side matching and passive anti-spoofing, checks card status again and commits the session in a replica-set transaction. Identical successfully used decoded pixel captures are rejected during the session retention window. Failed or expired challenges require a new scan.

200 response data: tokenType (Bearer), accessToken (JWT), expiresIn (seconds, 86400 for a new login). The app should use the returned expiresIn or the JWT exp claim to determine when the token expires. Use Authorization: Bearer <accessToken> for GET /api/v1/auth/profile and POST /api/v1/auth/logout. Logout revokes the session. Login remains unavailable until the Python service is configured and functioning.

Errors: 400 INVALID_INPUT or INVALID_UPLOAD; 401 INVALID_CARD, INVALID_CHALLENGE or FACE_VERIFICATION_FAILED; 415 INVALID_CONTENT_TYPE; 429 rate limit; 503 VERIFICATION_UNAVAILABLE. JSON responses use success, data or error, and requestId.

Test with real authorized employees: valid capture, wrong face, multi-face, blurred/low-quality capture, printed portrait, phone-screen replay, modified/re-encoded replay, expired challenge, reused challenge, revoked card and logout. Do not enable production access until accuracy and spoof resistance are accepted.



## Company card QR for the admin portal

After approval, request GET /api/v1/admin/executives/:id/card/qr through the authenticated admin portal server. Replace :id with the issued executive ID. The response contains PNG bytes. Embed the PNG unchanged in the custom card layout. Print the name, ID, phone number, and designation as separate text on the card. For a full PDF use GET /api/v1/admin/executives/:id/card.

Unapproved, revoked, or unavailable cards return HTTP 404. Cards previously generated from employee details alone need a replacement QR from this endpoint. An already approved executive can download a corrected card without registering again.

Pass the raw decoded QR string in the JSON body of POST /api/v1/auth/login/card as {"card_reference":"<decoded QR string>"}. Complete live selfie verification after receiving the login challenge.

New backend-generated QR codes contain JSON with `full_name`, `executive_id`, `phone_number`, `designation`, and `card_reference`. Send the entire decoded string in the request's `card_reference` field so the backend can check all four details against the approved executive. A JSON QR missing a required field returns HTTP 400. A mismatch returns HTTP 401 without identifying which field differed. Anyone scanning the QR can read its display fields. A card with only display fields must be regenerated using the admin QR endpoint above. Previously issued plain-reference QR codes are still accepted.

The mobile profile response includes data.executive_image_path, usually /api/v1/auth/profile/image. Fetch this path with the same executive Bearer token. It returns JPEG bytes for the signed-in executive only. The response uses Cache-Control: private, no-store. Use a placeholder if the path is null or the photo is unavailable.
