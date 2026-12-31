# Zeera API route tree

## Node.js field backend

63 explicitly declared method and path combinations. Paths include the mounted /api/v1 prefix. Braces mark path parameters.

```plaintext
/
└── /api
    └── /v1
        ├── /integrations
        │   └── /partner
        │       └── /onboarding-events
        │           └── POST
        ├── /health
        │   ├── GET
        │   └── OPTIONS
        ├── /auth
        │   ├── /send-otp
        │   │   └── POST
        │   ├── /verify-otp
        │   │   └── POST
        │   ├── /register
        │   │   └── POST
        │   ├── /registration-status
        │   │   └── GET
        │   ├── /login
        │   │   ├── /readiness
        │   │   │   └── GET
        │   │   ├── /card
        │   │   │   └── POST
        │   │   └── POST
        │   ├── /profile
        │   │   ├── GET
        │   │   └── /image
        │   │       └── GET
        │   └── /logout
        │       └── POST
        ├── /admin
        │   ├── /duty
        │   │   ├── GET
        │   │   └── /{id}
        │   │       └── /route
        │   │           └── GET
        │   ├── /locations
        │   │   ├── /live
        │   │   │   └── GET
        │   │   └── /events
        │   │       └── GET
        │   ├── /territories
        │   │   ├── GET
        │   │   ├── POST
        │   │   └── /{id}
        │   │       └── PATCH
        │   ├── /assignments
        │   │   ├── GET
        │   │   ├── POST
        │   │   └── /{id}
        │   │       └── /end
        │   │           └── POST
        │   ├── /leads
        │   │   ├── GET
        │   │   ├── POST
        │   │   └── /{id}
        │   │       ├── PATCH
        │   │       ├── /visits
        │   │       │   ├── GET
        │   │       │   └── /{visitId}
        │   │       │       └── /corrections
        │   │       │           └── POST
        │   │       ├── /duplicates
        │   │       │   └── GET
        │   │       ├── /duplicate-review
        │   │       │   └── POST
        │   │       └── /image
        │   │           ├── POST
        │   │           └── GET
        │   ├── /followups
        │   │   ├── GET
        │   │   └── /{id}
        │   │       └── PATCH
        │   ├── /onboardings
        │   │   ├── GET
        │   │   └── /{id}
        │   │       ├── /claims
        │   │       │   └── GET
        │   │       ├── /history
        │   │       │   └── GET
        │   │       └── /review
        │   │           └── POST
        │   ├── /registrations
        │   │   ├── GET
        │   │   └── /{id}
        │   │       ├── GET
        │   │       ├── /selfie
        │   │       │   └── GET
        │   │       ├── /approve
        │   │       │   └── POST
        │   │       ├── /reject
        │   │       │   └── POST
        │   │       └── /correction
        │   │           └── POST
        │   └── /executives
        │       └── /{id}
        │           └── /card
        │               ├── GET
        │               └── /qr
        │                   └── GET
        └── /mobile
            ├── /territories
            │   └── GET
            ├── /leads
            │   ├── /{id}
            │   │   ├── /image
            │   │   │   ├── POST
            │   │   │   └── GET
            │   │   └── /visits
            │   │       └── GET
            │   ├── GET
            │   └── POST
            ├── /visits
            │   └── POST
            ├── /followups
            │   ├── POST
            │   ├── GET
            │   └── /{id}
            │       └── PATCH
            ├── /onboardings
            │   ├── GET
            │   └── /link
            │       └── POST
            ├── /commissions
            │   └── GET
            ├── /duty
            │   ├── /eligibility
            │   │   └── POST
            │   ├── /start
            │   │   └── POST
            │   └── /{id}
            │       └── /stop
            │           └── POST
            └── /locations
                └── /batch
                    └── POST
```

The tree lists explicit route handlers. Express can handle HEAD through GET and can automatically answer OPTIONS. The health route declares OPTIONS explicitly. The admin location events GET streams server-sent events.

## Python face verification service

These routes use the separate face verification service origin.

```plaintext
/
├── /health
│   └── GET
├── /ready
│   └── GET
└── /verify
    └── POST
```
