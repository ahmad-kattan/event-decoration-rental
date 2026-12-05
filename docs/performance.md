# Performance Optimization

This document lists only what is implemented in the code under `project/src`. Each item names the place where it lives.

## 1. Database access

### Indexes
Defined in `prisma/schema.prisma` for the columns the API filters and joins on most:

| Model | Index | Used for |
|---|---|---|
| `Booking` | `customerId`, `status`, `(startDate, endDate)` | customer booking list, status filters, availability range checks |
| `BookingItem` | `bookingId`, `itemId` | loading a booking's lines, counting reserved quantity per item |
| `BookingPackage` | `bookingId` | loading a booking's packages |
| `WalletTransaction` | `walletId`, `bookingId` | wallet ledger and per-booking transactions |
| `Session` | `(userId, revokedAt)` | listing and revoking active sessions |
| `RefreshToken` | `(sessionId, usedAt)` | refresh-token rotation checks |
| `IdentityVerification` | `(userId, status)` | latest verification status per user |

Unique constraints (`User.email`, `User.phone`, `RefreshToken.tokenHash`, `EventType.name`, `InspectionItem(bookingId, itemId)`) also give indexed lookups.

### Transactions
Multi-step writes run inside `prisma.$transaction` so they commit or roll back together and never leave partial state. Used in the auth, bookings, bookings-workflow, items, packages, event-types, users, verification and wallet services.

### Row locking
`SELECT ... FOR UPDATE` is used in `bookings.service.ts` and `items.service.ts` to serialize concurrent writers on the same item or booking. This prevents two requests from reserving the same stock, or from editing an item while a booking is being checked.

### Batch inserts
Booking lines, booking packages and package contents are written with `createMany` (`bookings.service.ts`, `bookings-workflow.service.ts`, `packages.service.ts`) instead of one insert per row.

### Bounded queries
List endpoints use `take` (with pagination) in the bookings, items, packages, users, wallet, verification and event-types services, so no endpoint loads an entire table.

### Connection pooling
A single `PrismaService` instance is shared across the app. It owns one `pg` `Pool` behind the Prisma `pg` adapter and closes both the client and the pool in `onModuleDestroy`.

## 2. Availability calculation

Availability is computed as the **peak concurrent reserved quantity** over the requested date range (`peakConcurrentQuantity` in `items/reserved-peak.util.ts`). The overlapping bookings are fetched once and the peak is computed in memory, rather than querying each day of the range separately. The function is covered by unit tests.

## 3. Parallel work

Independent asynchronous operations run with `Promise.all`, for example in the availability, quote, dashboard and verification services, so their latency overlaps instead of adding up.

## 4. Request handling

- **Rate limiting:** `ThrottlerModule` is registered in `AppModule` to limit repeated requests, which protects the login and registration endpoints from abuse.
- **Input validation:** a global `ValidationPipe` rejects invalid payloads before they reach the service and database layers.
- **Upload size cap:** image uploads are limited by `MAX_IMAGE_SIZE_MB`.
- **Stored price snapshots:** `BookingItem.priceSnapshot` and `BookingPackage.priceSnapshot` keep the price at booking time, so reading a booking never needs to recompute prices from the live catalog.
- **Stored totals:** booking totals (`rentalTotal`, `serviceTotal`, `insuranceAmount`, `lateFee`, `compensationTotal`) are saved on the `Booking` row, so list and dashboard endpoints read them directly instead of aggregating lines.
