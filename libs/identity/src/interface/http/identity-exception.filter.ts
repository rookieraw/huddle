import {
  BadRequestException,
  Catch,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthenticationRequiredError } from '../../application/errors/authentication-required.error';
import { EmailAlreadyRegisteredError } from '../../application/errors/email-already-registered.error';
import { EmailNotVerifiedError } from '../../application/errors/email-not-verified.error';
import { ForbiddenError } from '../../application/errors/forbidden.error';
import { InvalidCredentialsError } from '../../application/errors/invalid-credentials.error';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';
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
 * Writes the stable application error envelope for the Identity errors that
 * have been migrated to it, for one operation. Errors of any other type are
 * not caught here and keep their current framework handling.
 */
@Catch(
  BadRequestException,
  EmailAlreadyRegisteredError,
  VerificationTokenInvalidError,
  InvalidCredentialsError,
  EmailNotVerifiedError,
  RefreshTokenInvalidError,
  AuthenticationRequiredError,
  ForbiddenError,
  OAuthAuthenticationFailedError,
)
export class IdentityExceptionFilter implements ExceptionFilter {
  constructor(readonly operation: IdentityOperation) {}

  catch(exception: Error, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (exception instanceof BadRequestException) {
      const fields = failingFieldsOf(exception);

      if (fields === undefined) {
        // Temporary until the filter catches every error: keep the
        // framework's answer instead of guessing a client error.
        writeFrameworkResponse(response, exception);
        return;
      }
      writeErrorResponse(
        response,
        'VALIDATION_FAILED',
        validationDetailsOf(this.operation, fields),
      );
      return;
    }
    writeErrorResponse(response, codeOf(exception));
  }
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

/** One detail per failing field, once each, in the validation table order. */
function validationDetailsOf(
  operation: IdentityOperation,
  fields: readonly string[],
): ValidationDetail[] {
  const table = validationTableOf(operation) ?? {};
  const unlisted = fields.filter(
    (field) => !Object.prototype.hasOwnProperty.call(table, field),
  );

  // Reached only if a request DTO declares a field its table does not list.
  if (unlisted.length > 0) {
    throw new Error(
      `IdentityExceptionFilter has no validation detail for ${unlisted.join(', ')} in ${operation}`,
    );
  }
  return Object.entries(table)
    .filter(([field]) => fields.includes(field))
    .map(([field, message]) => ({ field, message }));
}

function codeOf(exception: Error): IdentityErrorCode {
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
  // Reached only if @Catch lists a type that has no code here.
  throw new Error(
    `IdentityExceptionFilter caught an error it has no code for: ${exception.name}`,
  );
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

/** The answer Nest's default exception handling gives an HTTP exception. */
function writeFrameworkResponse(
  response: Response,
  exception: BadRequestException,
): void {
  const body = exception.getResponse();
  const status = exception.getStatus();

  response
    .status(status)
    .json(
      typeof body === 'object' ? body : { statusCode: status, message: body },
    );
}
