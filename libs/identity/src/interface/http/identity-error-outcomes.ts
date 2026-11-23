import { HttpStatus } from '@nestjs/common';

/**
 * The status and fixed public message of each Identity error code. The
 * exception filter writes its responses from this table, and the
 * documentation takes its examples from it.
 */
export const identityErrorOutcomes = {
  EMAIL_ALREADY_REGISTERED: {
    status: HttpStatus.CONFLICT,
    message: 'Email is already registered.',
  },
} as const;

export type IdentityErrorCode = keyof typeof identityErrorOutcomes;
