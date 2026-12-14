import { HttpStatus } from '@nestjs/common';
import type { LoginUserDto } from './dto/login-user.dto';
import type { LogoutDto } from './dto/logout.dto';
import type { RefreshTokenDto } from './dto/refresh-token.dto';
import type { RegisterUserDto } from './dto/register-user.dto';
import type { VerifyEmailQueryDto } from './dto/verify-email-query.dto';
import type { IdentityOperation } from './identity-operation';

/**
 * The status and fixed public message of each Identity error code. The
 * exception filter writes its responses from this table, and the
 * documentation takes its examples from it.
 */
export const identityErrorOutcomes = {
  VALIDATION_FAILED: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Request validation failed.',
  },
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
  OAUTH_AUTHENTICATION_FAILED: {
    status: HttpStatus.UNAUTHORIZED,
    message: 'Provider authentication failed.',
  },
  DEPENDENCY_UNAVAILABLE: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message: 'A required service is temporarily unavailable.',
  },
  INTERNAL_ERROR: {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    message: 'An unexpected error occurred.',
  },
} as const;

export type IdentityErrorCode = keyof typeof identityErrorOutcomes;

/**
 * The challenge every 401 carries in WWW-Authenticate. The exception filter
 * sends it, and the documentation lists it.
 */
export const bearerChallenge = 'Bearer realm="huddle"';

/** A validation table: each declared field's fixed detail message. */
type ValidationTable = Readonly<Record<string, string>>;

/**
 * Each operation's validation table, in the order of the contract's table:
 * the field order of `VALIDATION_FAILED` details. Each table covers exactly
 * its request DTO's fields, which the compiler checks.
 */
const identityValidationTables = {
  register: {
    email: 'email must be a valid email address.',
    password: 'password must be a string of at least 8 characters.',
    displayName: 'displayName must have 1 to 50 characters after trimming.',
  } satisfies Record<keyof RegisterUserDto, string>,
  verify: {
    token: 'token must be a single non-empty value.',
  } satisfies Record<keyof VerifyEmailQueryDto, string>,
  login: {
    email: 'email must be a valid email address.',
    password: 'password must be a string.',
  } satisfies Record<keyof LoginUserDto, string>,
  refresh: {
    refreshToken: 'refreshToken must be a string.',
  } satisfies Record<keyof RefreshTokenDto, string>,
  logout: {
    refreshToken: 'refreshToken must be a string.',
  } satisfies Record<keyof LogoutDto, string>,
} satisfies Partial<Record<IdentityOperation, ValidationTable>>;

/** The validation table of an operation, or undefined if it validates no input. */
export function validationTableOf(
  operation: IdentityOperation,
): ValidationTable | undefined {
  const tables: Partial<Record<IdentityOperation, ValidationTable>> =
    identityValidationTables;

  return tables[operation];
}
