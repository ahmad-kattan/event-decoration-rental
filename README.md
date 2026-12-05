# Event Decoration Rental System

Backend for a company that rents out event decorations and supplies (single items and ready-made packages) for a fixed period, takes them back, and rents them out again. Nothing is sold.

It covers the full rental cycle: catalog, stock availability, bookings, a wallet-based payment flow, delivery and return, insurance, late fees, compensation for damaged or missing items, and one-time customer identity verification.

## Tech stack

- **NestJS 12** (TypeScript, ESM)
- **Prisma 7** with **PostgreSQL** (`@prisma/adapter-pg`)
- **JWT** authentication with rotating refresh tokens (Passport)
- **class-validator / class-transformer** for DTO validation, **Joi** for environment validation
- **Swagger (OpenAPI)** for interactive API docs
- **Vitest** for tests

## Features

- Authentication with sessions: register, login, refresh (rotation and reuse detection), logout, logout from other devices, list and revoke sessions
- Roles: `CUSTOMER`, `EMPLOYEE`, `ADMIN`
- Catalog: event types, items (with stock quantities and images) and packages (bundles of items)
- One-time identity verification per account (front and back of the ID), reviewed by staff
- Price quote and availability check before booking
- Booking requests with stock locking, so two customers cannot book the same last unit
- Mock wallet: top-up, hold, release, charges, full transaction history
- Staff workflow: accept or reject, deliver, mark returned, inspect and settle
- Insurance, cancellation fee, late fee and compensation, all settled through the wallet
- Dashboards for customers, employees and admins

## Architecture

A modular monolith built with NestJS: one module per feature (auth, users, wallet, event types, items, packages, verification, bookings, dashboard), one PostgreSQL database, and one uploads volume.

Every request goes through the same path:

1. **CORS** and a strict **ValidationPipe** (unknown fields are rejected).
2. **JwtAuthGuard** verifies the access token, then **RolesGuard** checks the role declared with `@Auth(...)`.
3. The **controller** passes the validated DTO to a **service**, which enforces ownership and business rules and talks to the database through Prisma.
4. Responses are wrapped by a global interceptor, and errors by a global exception filter.

![System design](docs/system-design.svg)

Main engineering decisions: prices are copied into each booking (snapshots), money moves through a wallet ledger with a company wallet, booking statuses change only through a state machine with conditional updates, and stock is protected with row locks. Details are in the sections below.

## Database design

![ERD](docs/erd.svg)

## Repository structure

```
event-decoration-rental/
├── project/    NestJS application (src, prisma schema and seed)
├── test/       tests (unit, e2e) and their README
├── docs/       swagger.json, erd.svg, system-design.svg,
│               roles-permissions.svg, performance.md
└── README.md
```

| Document | Content |
|---|---|
| [docs/swagger.json](docs/swagger.json) | Full OpenAPI specification |
| [docs/erd.svg](docs/erd.svg) | Database diagram |
| [docs/system-design.svg](docs/system-design.svg) | System architecture and deployment |
| [docs/roles-permissions.svg](docs/roles-permissions.svg) | Roles and authorization flow |
| [docs/performance.md](docs/performance.md) | Performance optimizations applied in the code |

## Getting started

### Prerequisites

- A current Node.js LTS
- PostgreSQL

### Setup

```bash
git clone https://github.com/ahmad-kattan/event-decoration-rental.git
cd event-decoration-rental/project
npm install
```

Create a `.env` file in the `project/` folder (see [Environment variables](#environment-variables) for the full list):

```env
DATABASE_URL=postgresql://user:password@localhost:5432/event_rental
JWT_SECRET=change-me
JWT_EXPIRES_IN=15m
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=change-me-please
BASE_URL=http://localhost:3000
```

Then:

```bash
npx prisma generate
npx prisma migrate dev      # creates the tables
npx prisma db seed          # creates the admin account (see Seeding)
npm run start:dev
```

The server listens on port `3000`. All API routes are served under the `/api` prefix, and uploaded catalog images under `/files` (outside the prefix). The interactive Swagger docs are at `/docs`, and the OpenAPI JSON at `/docs-json` (also saved as [`docs/swagger.json`](docs/swagger.json)).

### Seeding

`npx prisma db seed` runs `prisma/seed.ts` (configured in `prisma.config.ts`). It is safe to run more than once. It creates:

- **The ADMIN account** from `ADMIN_EMAIL` and `ADMIN_PASSWORD`, together with its wallet. This wallet is the **company wallet**: it receives rent, fees, late fees and compensation. Without it, delivering a booking, charging a cancellation fee or settling an inspection fails with `Company wallet missing`. If the account already exists it is kept as `ADMIN` and re-activated, but its password is not changed. Keep a single `ADMIN` account, because the company wallet is looked up as the wallet of the admin user.
- **A demo customer** (`customer@example.com` / `Customer123!`) with an empty wallet, created **only when `SEED_DEMO_CUSTOMER=true`** is set (local development). It is skipped by default, so a deployed environment never gets an account with a known password.

After seeding, log in as the admin and create employees, then event types, items and packages.

### Scripts

Run these from the `project/` folder.

| Script | Purpose |
|---|---|
| `npm run start:dev` | Run with file watching |
| `npm run build` | Compile to `dist/` |
| `npm run lint` | Lint with oxlint |
| `npm test` | Run unit tests (Vitest) |
| `npm run test:cov` | Tests with coverage |
| `npm run test:e2e` | End-to-end tests |

## Environment variables

The variables marked as required are validated at startup (Joi): the app does not start without them.

| Variable | Required | Description | Default |
|---|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string | none |
| `JWT_SECRET` | yes | Secret used to sign access tokens | none |
| `JWT_EXPIRES_IN` | yes | Access token lifetime, for example `15m` | none |
| `ADMIN_EMAIL` | yes | Email of the admin account created by the seed | none |
| `ADMIN_PASSWORD` | yes | Password of the admin account (at least 6 characters) | none |
| `BASE_URL` | yes | Public URL of the API, used to build image URLs (`<BASE_URL>/files/...`) | none |
| `UPLOADS_DIR` | no | Directory where uploaded files are stored | `./uploads` |
| `MAX_IMAGE_SIZE_MB` | no | Maximum size of an uploaded image | `5` |
| `CORS_ORIGINS` | no | Comma-separated list of allowed front-end origins | `http://localhost:5173` |
| `INSURANCE_PERCENT` | no | Insurance as a percentage of the rental total. Copied into each booking when it is created | `20` |
| `CANCEL_FEE_PERCENT` | no | Cancellation fee (percentage of the rental total) when an `ACCEPTED` booking is cancelled | `10` |
| `LATE_FEE_PERCENT_PER_DAY` | no | Late fee per late day (percentage of the rental total) | `2` |
| `LOW_STOCK_THRESHOLD` | no | Items with this many units or fewer available today appear in the employee dashboard | `2` |
| `SEED_DEMO_CUSTOMER` | no | Set to `true` to create the demo customer when seeding (local use only) | unset |

The three percentage variables must be between 0 and 100, and `LOW_STOCK_THRESHOLD` must be a non-negative integer. Invalid values stop the app at startup.

## Deploying on Railway

1. Create a Railway project and add a **PostgreSQL** database.
2. Add the repository as a service and set its **Root Directory** to `/project` (the application lives in that folder). In its **Networking** settings, generate a public domain.
3. Set the service variables:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (replace `Postgres` with the name of your database service) |
   | `JWT_SECRET` | a long random string |
   | `JWT_EXPIRES_IN` | for example `15m` |
   | `ADMIN_EMAIL`, `ADMIN_PASSWORD` | the admin account for the seed |
   | `BASE_URL` | `https://<your-app>.up.railway.app` (the domain from step 2) |
   | `CORS_ORIGINS` | the origin(s) of your front end, comma-separated |
   | `UPLOADS_DIR` | `/data/uploads` (see step 5) |
   | `PORT` | `3000` (the port the app listens on, so Railway routes traffic to it) |

   The business percentages are optional and fall back to their defaults.
4. Set the **build command**:
   ```bash
   npx prisma generate && npm run build
   ```
   and the **start command**:
   ```bash
   npx prisma migrate deploy && node dist/src/main.js
   ```
   Alternatively, put `npx prisma migrate deploy` in Railway's **Pre-deploy command** and keep the start command to `node dist/src/main.js`. Either way, the `prisma` CLI must be available at runtime.
5. Add a **Volume** to the service and mount it on `/data`. Railway's container disk is ephemeral: without a volume, every uploaded image (including identity documents) is lost on each redeploy.
6. Run the seed once against the production database, from your machine, using the database's **public** connection URL (the internal URL is only reachable inside Railway):
   ```bash
   DATABASE_URL="<public-database-url>" ADMIN_EMAIL="<email>" ADMIN_PASSWORD="<password>" npx prisma db seed
   ```
7. Open `https://<your-app>.up.railway.app/docs` to verify.

## API overview

Every endpoint is documented in Swagger. Request bodies are validated strictly: unknown fields are rejected with a 400. Money amounts in responses are strings with two decimals (for example `"450.00"`). Errors have this shape:

```json
{
  "success": false,
  "statusCode": 400,
  "message": "Too many files",
  "timestamp": "2026-12-03T09:32:05.355Z",
  "path": "/api/verification"
}
```

| Module | What it does |
|---|---|
| Auth | Register, login, refresh, profile, logout, sessions |
| Users | Admin creates employees and activates or deactivates accounts |
| Wallet | Balance, mock top-up, transaction history |
| Event types | Types of events (wedding, birthday, ...) managed by staff |
| Items | Catalog items with stock, prices and images |
| Packages | Bundles of items with a daily price |
| Verification | ID verification: submit, status, staff review |
| Bookings | Quote, create, list, view, review, cancel, deliver, return, inspect |
| Dashboard | Read-only statistics per role |

### Catalog endpoints

| Endpoint | Role | Purpose |
|---|---|---|
| `GET /api/items`, `GET /api/items/:id` | Any logged-in user | Browse items (customers see active items and public fields only) |
| `POST /api/items`, `PATCH /api/items/:id` | Employee, Admin | Create or update an item (`isActive: false` to disable it) |
| `POST /api/items/:id/image`, `DELETE /api/items/:id/image` | Employee, Admin | Upload, replace or remove the image |
| `GET /api/packages`, `GET /api/packages/:id` | Any logged-in user | Browse packages (customers see active ones only) |
| `POST /api/packages`, `PATCH /api/packages/:id` | Employee, Admin | Create or update a package (sending `items` replaces its contents) |
| `POST /api/packages/:id/image`, `DELETE /api/packages/:id/image` | Employee, Admin | Upload, replace or remove the image |
| `GET /api/event-types` | Any logged-in user | List event types (customers see active ones only) |
| `POST /api/event-types`, `PATCH /api/event-types/:id` | Employee, Admin | Create or update an event type |

### Booking endpoints

| Endpoint | Role | Purpose |
|---|---|---|
| `POST /api/bookings/quote` | Customer | Price and availability for a selection, without booking |
| `POST /api/bookings` | Customer | Create a booking request and hold the full amount |
| `GET /api/bookings/me` | Customer | My bookings (paginated, filter by status and start date) |
| `GET /api/bookings` | Employee, Admin | All bookings (paginated, filters) |
| `GET /api/bookings/:id` | Any | Booking details (customers see only their own) |
| `PATCH /api/bookings/:id/accept` | Employee, Admin | `PENDING` to `ACCEPTED` |
| `PATCH /api/bookings/:id/reject` | Employee, Admin | `PENDING` to `REJECTED` (optional reason) |
| `PATCH /api/bookings/:id/cancel` | Customer | Cancel my booking |
| `PATCH /api/bookings/:id/deliver` | Employee, Admin | `ACCEPTED` to `IN_PROGRESS` |
| `PATCH /api/bookings/:id/return` | Employee, Admin | `IN_PROGRESS` to `RETURNED` |
| `PATCH /api/bookings/:id/inspect` | Employee, Admin | Inspect, settle and close: `RETURNED` to `COMPLETED` |

### Verification and dashboard endpoints

| Endpoint | Role | Purpose |
|---|---|---|
| `POST /api/verification` | Customer | Submit ID front (`front`) and back (`back`) as multipart form data |
| `GET /api/verification/me` | Customer | My verification status |
| `GET /api/verification` | Employee, Admin | List requests (pending by default) |
| `GET /api/verification/:id/image/:side` | Employee, Admin | View `front` or `back` of the ID (private, never cached) |
| `PATCH /api/verification/:id/approve` | Employee, Admin | Approve |
| `PATCH /api/verification/:id/reject` | Employee, Admin | Reject with a reason shown to the customer |
| `GET /api/dashboard/customer` | Customer | My active bookings and wallet balance |
| `GET /api/dashboard/employee` | Employee, Admin | Daily operations numbers |
| `GET /api/dashboard/admin?from&to` | Admin | Revenue, bookings by status, top items, new customers |

## Roles and permissions

| Capability | Customer | Employee | Admin |
|---|---|---|---|
| Register, login, manage own sessions | yes | yes | yes |
| Create employees, activate or deactivate accounts | no | no | yes |
| Browse the catalog | active entries only (items hide stock and replacement value) | all | all |
| Manage event types, items, packages and images | no | yes | yes |
| Submit identity verification | yes | no | no |
| Review identity verification | no | yes | yes |
| Quote, create and cancel bookings | own | no | no |
| View all bookings, accept, reject, deliver, return, inspect | no | yes | yes |
| Dashboard | customer | employee | employee and admin |

A customer must have an **approved** identity verification before creating a booking.

The authorization flow and the full endpoint matrix are in [docs/roles-permissions.svg](docs/roles-permissions.svg).

## Authentication flow

1. **Register** creates a customer account and its wallet in one transaction.
2. **Login** returns an access token (a JWT that lives for `JWT_EXPIRES_IN`) and a refresh token, and creates a session (device and IP are recorded).
3. Send the access token as `Authorization: Bearer <token>` on every request.
4. When the access token expires, call **refresh**. Each refresh token can be used once: the response contains a new pair, and reusing an already-used refresh token is detected and rejected.
5. **Logout** ends the current session. **Logout others** ends every other session. Sessions can be listed and revoked one by one.
6. Deactivating a user (admin) revokes all of that user's sessions.

## Booking lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING: customer submits
    PENDING --> ACCEPTED: staff accepts
    PENDING --> REJECTED: staff rejects
    PENDING --> CANCELLED: customer cancels
    ACCEPTED --> CANCELLED: customer cancels (fee)
    ACCEPTED --> IN_PROGRESS: delivered or picked up
    IN_PROGRESS --> RETURNED: items returned
    RETURNED --> COMPLETED: inspection and settlement
```

Every status change goes through one state machine, and each update is conditional on the current status, so two staff members acting at the same moment cannot both succeed.

Bookings in `PENDING`, `ACCEPTED`, `IN_PROGRESS` and `RETURNED` hold stock. `REJECTED`, `CANCELLED` and `COMPLETED` do not.

## Pricing rules

- **Days** = end date minus start date plus one (both days count). Maximum 30 days, no dates in the past.
- **Items:** quantity x daily price x days. **Packages:** daily price x days (a package is booked once, without a quantity).
- **Delivery and installation fee:** charged once per piece (not per day), including the pieces inside packages. It is zero for `SELF_PICKUP`.
- **Insurance** = `INSURANCE_PERCENT` of the **rental total only** (delivery fee excluded).
- **Held amount** = rental + service + insurance.
- All amounts are rounded half up to two decimals, and the quote and the booking use the same pricing function.

## Availability and stock

```
available = totalQuantity - maintenanceQuantity - damagedQuantity - reserved
```

`reserved` is the sum of booked quantities of stock-holding bookings whose dates overlap the requested period (dates are inclusive). The calculation is conservative: it sums every overlapping booking, even two bookings that do not overlap each other.

A package is expanded into its items when booked, so availability is computed on a single table. If the same item is booked individually and inside a package, the quantities are added up.

**Concurrency:** while creating a booking, the affected item rows are locked (`SELECT ... FOR UPDATE`, ordered by id to avoid deadlocks) and availability is checked again after the lock, inside the same transaction. Editing an item's quantities takes the same lock, and an edit that would push the usable quantity (total - maintenance - damaged) below the peak quantity reserved at the same time is rejected.

## Money flow (mock wallet)

Each wallet has an `availableBalance` and a `heldBalance`. The **company wallet** is the wallet of the admin account.

| Event | Wallet effect |
|---|---|
| Create booking | `HOLD` of rental + service + insurance (available to held) |
| Reject | `RELEASE` of the full held amount |
| Cancel while `PENDING` | `RELEASE` of the full held amount |
| Cancel while `ACCEPTED` | `CANCEL_FEE` (`CANCEL_FEE_PERCENT` of the rental total) to the company, the rest `RELEASE`d |
| Deliver | `RENT_CHARGE` of rental + service to the company, the insurance stays held |
| Inspect and settle | `COMPENSATION` and `LATE_FEE` taken from the insurance, the rest returned as `INSURANCE_REFUND` |

Cancelling after delivery is not allowed. Every charge to the company is recorded twice, once on the customer's wallet and once on the company's.

**Late fee:** `LATE_FEE_PERCENT_PER_DAY` of the rental total per late day. Late days are counted from the day after the end date until the return date, and are calculated when the booking is marked as returned.

**Inspection and settlement** is a single transaction (`PATCH /api/bookings/:id/inspect`):

- Staff submits one line per booked item with `okQuantity`, `damagedQuantity`, `missingQuantity`, and an optional `compensationAmount`. For every item, ok + damaged + missing must equal the booked quantity.
- Compensation per item cannot exceed the item's replacement value times (damaged + missing).
- Damaged units are added to the item's `damagedQuantity`, missing units are removed from its `totalQuantity`, and sound units become available again.
- Compensation and late fee are deducted from the insurance and **never exceed it**. If they do, compensation is collected first and the rest is reported as `uncollected` in the response.

**Worked example:** 3 days, a package at 100/day, 10 chairs at 5/day, delivery fee 50, insurance 20%.
Rental = 450, insurance = 90, held = 590. On delivery 500 goes to the company and 90 stays held. If the return is 2 days late (late fee 18) and compensation is 40, then 58 is deducted and 32 is refunded.

## Identity verification

- Done once per account, from the customer's profile, not per booking.
- The customer uploads two images: the front and the back of the ID (form fields `front` and `back`). Staff review them and approve or reject (a rejection requires a reason the customer can see).
- A customer can have only one pending request at a time, and can submit a new one after a rejection.
- Images are stored in a private folder. They are never exposed as public files and no file path appears in any response: staff open them through a protected endpoint.

## File storage

- Uploads are stored on the server's local disk under `UPLOADS_DIR`, split into `public/` and `private/`.
- **Public** (catalog images of items and packages): served at `<BASE_URL>/files/...`.
- **Private** (identity documents): never served statically, only through the protected verification endpoint.
- Files are validated by their real content (magic bytes), not by the declared MIME type. Allowed: JPEG, PNG, WebP, up to `MAX_IMAGE_SIZE_MB`.
- When a file is replaced or removed, the old one is deleted only after the database update succeeds.
- In production, mount a persistent volume on `UPLOADS_DIR`.

## Dashboards

- **Customer:** active bookings and wallet balance.
- **Employee:** pending bookings, deliveries due today, returns due today, late returns, pending identity verifications, and items running low on stock today.
- **Admin:** for a date range (`from` and `to`, inclusive, `YYYY-MM-DD`, default last 30 days): revenue from the company wallet only (rent, cancellation fees, late fees, compensation), bookings by status, top rented items, and new customers.

Revenue counts when money actually reaches the company, so rent appears at delivery, not at booking time.

## Testing

Run from the `project/` folder:

```bash
npm test          # unit tests
npm run test:cov  # unit tests with coverage
npm run test:e2e  # end-to-end smoke test
```

Tests live in the top-level [`test/`](test/) folder (see [test/README.md](test/README.md)):

- `test/unit`: pricing rules, reserved-peak availability calculation, wallet service, Prisma service.
- `test/e2e`: boots the application and checks that protected routes reject requests without a token.

## Scope and limitations

- One company and one warehouse.
- The wallet is a mock: there is no real payment gateway.
- Amounts owed beyond the insurance are reported but not collected automatically.
- A booking that was accepted but never delivered keeps holding stock until it is cancelled.
- Dates are handled in UTC.
- Hard deletion is not available for event types, items and packages: they are deactivated instead.
