# Tests

This folder holds the automated tests of the backend, written with [Vitest](https://vitest.dev/) (and Supertest for the HTTP test).

```
test/
├── unit/   one file per service or utility under test
└── e2e/    boots the whole application and calls it over HTTP
```

## Running

Run these commands from the `project/` folder.

```bash
npm test            # unit tests
npm run test:cov    # unit tests with a coverage report
npm run test:e2e    # end-to-end smoke test
```

The e2e test starts the full `AppModule`, which connects to PostgreSQL, so it needs a valid `DATABASE_URL` in `project/.env` and a reachable database. The unit tests do not call the API.

## Unit tests (`test/unit`)

Each file tests one piece of business logic in isolation.

| File | Tests | What it covers |
|---|---|---|
| `pricing.service.spec.ts` | 8 | Pricing rules: number of days, item and package totals, delivery and installation fee, insurance, rounding |
| `reserved-peak.util.spec.ts` | 6 | `peakConcurrentQuantity`: the peak quantity reserved at the same time, used for availability and for guarding item edits |
| `wallet.service.spec.ts` | 4 | Wallet operations (hold and balance rules), including rejecting a hold larger than the available balance |
| `prisma.service.spec.ts` | 1 | `PrismaService` is created correctly by the Nest testing module |

These cover the parts of the system where a mistake costs money or stock: price calculation, availability, and wallet balances.

## End-to-end test (`test/e2e`)

| File | What it checks |
|---|---|
| `app.e2e-spec.ts` | The application boots and a protected route (`GET /auth/profile`) rejects a request without a token with `401` |

It is a smoke test of the authentication layer and the application wiring, not a full business scenario.

## Not covered

- The full booking flow (quote, create, accept, deliver, return, inspect) is not covered by automated tests. It was verified manually through Swagger.
- There are no integration tests against a dedicated test database.
