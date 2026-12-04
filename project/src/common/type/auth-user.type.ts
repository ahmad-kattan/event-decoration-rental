import { Role } from '../../generated/prisma/enums.js';

export type AuthUser = {
  userId: number;
  sid: number;
  email: string;
  role: Role;
};
