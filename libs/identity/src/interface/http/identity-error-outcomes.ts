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
  VERIFICATION_TOKEN_INVALID: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Verification token is invalid or expired.',
  },
  INVALID_CREDENTIALS: {
    status: HttpStatus.UNAUTHORIZED,
    message: 'Email or password is invalid.',
  },
  EMAIL_NOT_VERIFIED: {
    status: HttpStatus.FORBIDDEN,
    message: 'Email address is not verified.',
  },
  REFRESH_TOKEN_INVALID: {
    status: HttpStatus.UNAUTHORIZED,
    message: 'Refresh token is invalid or expired.',
  },
  AUTHENTICATION_REQUIRED: {
    status: HttpStatus.UNAUTHORIZED,
    message: 'Authentication is required.',
  },
  FORBIDDEN: {
    status: HttpStatus.FORBIDDEN,
    message: 'Access is not allowed.',
  },
} as const;

export type IdentityErrorCode = keyof typeof identityErrorOutcomes;

/**
 * The challenge every 401 carries in WWW-Authenticate. The exception filter
 * sends it, and the documentation lists it.
 */
export const bearerChallenge = 'Bearer realm="huddle"';
