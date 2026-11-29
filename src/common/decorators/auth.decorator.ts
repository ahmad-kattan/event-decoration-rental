import { applyDecorators, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { RolesGuard } from '../guards/roles.guard.js';
import { Roles } from './roles.decorator.js';

/**
 * @Auth() ← أي مستخدم مسجَّل دخوله
 * @Auth(Role.CUSTOMER) ← عميل فقط
 * @Auth(Role.EMPLOYEE) ← موظف فقط
 * @Auth(Role.ADMIN) ← مدير فقط
 */
export const Auth = (...roles: Role[]) =>
  applyDecorators(
    UseGuards(JwtAuthGuard, RolesGuard),
    Roles(...roles),
    ApiBearerAuth(),
  );
