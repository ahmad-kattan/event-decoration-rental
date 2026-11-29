import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

const DESCRIPTION = [
  'Backend API for Event Decoration Rental: customers rent event decorations with wallet holds, bookings, and staff workflows.',
  '',
  '## Conventions',
  '',
  '**Responses.** Every successful response is `{ "success": true, "data": ... }`. Lists may also include `"meta"`.',
  '',
  '**Errors.** `{ "success": false, "statusCode": 400, "message": "...", "errors": [...], "timestamp": "...", "path": "..." }`. `errors` appears only for validation failures (HTTP 400).',
  '',
  '**Dates** are ISO 8601 in UTC.',
  '',
  '## Authentication',
  '',
  'Call `POST /api/auth/login`, then send `Authorization: Bearer <access_token>` on protected endpoints. The access token lasts 15 minutes; renew it with `POST /api/auth/refresh` (each refresh token can be used once; reusing one revokes every session of the user).',
  '',
  '## Rate limits',
  '',
  'Login: 5 attempts per minute. Everything else: 100 requests per minute per IP. Exceeding a limit returns HTTP 429.',
].join('\n');

export function setupSwagger(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Event Decoration Rental API')
    .setDescription(DESCRIPTION)
    .setVersion('1.0')
    .addBearerAuth()
    .addTag('Auth', 'Register, login, token refresh and device sessions')
    .addTag('Users', 'User profiles, employees and activation (admin)')
    .addTag('Wallet', 'Customer wallet balance, top-up and ledger')
    .addTag('EventTypes', 'Event type catalog (soft-disable via isActive)')
    .addTag('Items', 'Decoration items catalog')
    .addTag('Packages', 'Decoration packages and package items')
    .build();

  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
    },
  });
}
