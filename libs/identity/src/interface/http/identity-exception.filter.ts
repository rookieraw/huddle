import {
  BadRequestException,
  Catch,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthenticationRequiredError } from '../../application/errors/authentication-required.error';
import { DependencyUnavailableError } from '../../application/errors/dependency-unavailable.error';
import { EmailAlreadyRegisteredError } from '../../application/errors/email-already-registered.error';
import { EmailNotVerifiedError } from '../../application/errors/email-not-verified.error';
import { ForbiddenError } from '../../application/errors/forbidden.error';
import { InvalidCredentialsError } from '../../application/errors/invalid-credentials.error';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';
import { OAuthProviderFailureError } from '../../application/errors/oauth-provider-failure.error';
import { RefreshTokenInvalidError } from '../../application/errors/refresh-token-invalid.error';
import { VerificationTokenInvalidError } from '../../application/errors/verification-token-invalid.error';
import {
  bearerChallenge,
  identityErrorOutcomes,
  validationTableOf,
  type IdentityErrorCode,
} from './identity-error-outcomes';
import type { IdentityOperation } from './identity-operation';

type ValidationDetail = { field: string; message: string };

/**
 * Writes the stable application error envelope for every error of one
 * operation. An error that no rule classifies is INTERNAL_ERROR, never a
 * guessed client error. Each outcome is logged at its level, by its code,
 * the operation and its type names alone.
 */
@Catch()
export class IdentityExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(IdentityExceptionFilter.name);

  constructor(readonly operation: IdentityOperation) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { code, details } = classifiedOutcomeOf(
      this.operation,
      exception,
    ) ?? { code: 'INTERNAL_ERROR' };
    const level = logLevelOf(code, exception);

    if (level !== undefined) {
      this.logger[level](
        `${code} in ${this.operation}: ${typeNamesOf(exception)}`,
      );
    }
    writeErrorResponse(response, code, details);
  }
}

type ClassifiedOutcome = {
  code: IdentityErrorCode;
  details?: ValidationDetail[];
};

/** The outcome a rule classifies an error as, or undefined if none does. */
function classifiedOutcomeOf(
  operation: IdentityOperation,
  exception: unknown,
): ClassifiedOutcome | undefined {
  if (exception instanceof BadRequestException) {
    const fields = failingFieldsOf(exception);
    const details =
      fields === undefined ? undefined : validationDetailsOf(operation, fields);

    return details === undefined
      ? undefined
      : { code: 'VALIDATION_FAILED', details };
  }
  const code = codeOf(exception);

  return code === undefined ? undefined : { code };
}

/**
 * The failing top-level fields that the API Gateway validation pipe reports
 * as `{ fields }`. Identity cannot import the pipe's exception class, so it
 * recognizes the structure.
 */
function failingFieldsOf(
  exception: BadRequestException,
): readonly string[] | undefined {
  const body = exception.getResponse();

  if (
    typeof body === 'object' &&
    body !== null &&
    'fields' in body &&
    Array.isArray(body.fields) &&
    body.fields.every((field) => typeof field === 'string')
  ) {
    return body.fields as string[];
  }
  return undefined;
}

/**
 * One detail per failing field, once each, in the validation table order, or
 * undefined if the table does not list a failing field: reached only if a
 * request DTO declares a field its table does not list.
 */
function validationDetailsOf(
  operation: IdentityOperation,
  fields: readonly string[],
): ValidationDetail[] | undefined {
  const table = validationTableOf(operation) ?? {};

  if (
    !fields.every((field) => Object.prototype.hasOwnProperty.call(table, field))
  ) {
    return undefined;
  }
  return Object.entries(table)
    .filter(([field]) => fields.includes(field))
    .map(([field, message]) => ({ field, message }));
}

function codeOf(exception: unknown): IdentityErrorCode | undefined {
  if (exception instanceof EmailAlreadyRegisteredError) {
    return 'EMAIL_ALREADY_REGISTERED';
  }
  if (exception instanceof VerificationTokenInvalidError) {
    return 'VERIFICATION_TOKEN_INVALID';
  }
  if (exception instanceof InvalidCredentialsError) {
    return 'INVALID_CREDENTIALS';
  }
  if (exception instanceof EmailNotVerifiedError) {
    return 'EMAIL_NOT_VERIFIED';
  }
  if (exception instanceof RefreshTokenInvalidError) {
    return 'REFRESH_TOKEN_INVALID';
  }
  if (exception instanceof AuthenticationRequiredError) {
    return 'AUTHENTICATION_REQUIRED';
  }
  if (exception instanceof ForbiddenError) {
    return 'FORBIDDEN';
  }
  // Also a provider-side failure, which is a subclass.
  if (exception instanceof OAuthAuthenticationFailedError) {
    return 'OAUTH_AUTHENTICATION_FAILED';
  }
  if (exception instanceof DependencyUnavailableError) {
    return 'DEPENDENCY_UNAVAILABLE';
  }
  return undefined;
}

type LogLevel = 'log' | 'warn' | 'error';

// A provider-side failure shares its code with the user's refusals, so its
// type sets it apart: it may be Huddle's misconfiguration.
function logLevelOf(
  code: IdentityErrorCode,
  exception: unknown,
): LogLevel | undefined {
  return exception instanceof OAuthProviderFailureError
    ? 'warn'
    : logLevels[code];
}

/**
 * The level each outcome is logged at: refusals at info (Nest's `log`),
 * outages and unexpected failures at error, and other client errors not at
 * all. Every code must say.
 */
const logLevels: Record<IdentityErrorCode, LogLevel | undefined> = {
  VALIDATION_FAILED: undefined,
  EMAIL_ALREADY_REGISTERED: undefined,
  VERIFICATION_TOKEN_INVALID: undefined,
  INVALID_CREDENTIALS: 'log',
  EMAIL_NOT_VERIFIED: 'log',
  REFRESH_TOKEN_INVALID: 'log',
  AUTHENTICATION_REQUIRED: 'log',
  FORBIDDEN: 'log',
  OAUTH_AUTHENTICATION_FAILED: 'log',
  DEPENDENCY_UNAVAILABLE: 'error',
  INTERNAL_ERROR: 'error',
};

/**
 * The class names of an error and of the errors along its cause chain, each
 * once, joined by " <- ". Only names: messages may carry request values or
 * library text. A value that is not an error is named by its type.
 */
function typeNamesOf(exception: unknown): string {
  const names: string[] = [];
  const seen = new Set<unknown>();
  let current = exception;

  while (current instanceof Error && !seen.has(current)) {
    seen.add(current);
    names.push(current.constructor.name);
    current = current.cause;
  }
  return names.length > 0 ? names.join(' <- ') : typeof exception;
}

function writeErrorResponse(
  response: Response,
  code: IdentityErrorCode,
  details?: ValidationDetail[],
): void {
  const { status, message } = identityErrorOutcomes[code];

  if (status === HttpStatus.UNAUTHORIZED) {
    response.setHeader('WWW-Authenticate', bearerChallenge);
  }
  response
    .status(status)
    .json({ error: { code, message, ...(details && { details }) } });
}
