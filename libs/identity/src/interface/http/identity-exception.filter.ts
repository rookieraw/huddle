import {
  Catch,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { EmailAlreadyRegisteredError } from '../../application/errors/email-already-registered.error';
import {
  identityErrorOutcomes,
  type IdentityErrorCode,
} from './identity-error-outcomes';

/**
 * Writes the stable application error envelope for the Identity errors that
 * have been migrated to it. Errors of any other type are not caught here and
 * keep their current framework handling.
 */
@Catch(EmailAlreadyRegisteredError)
export class IdentityExceptionFilter implements ExceptionFilter {
  catch(exception: EmailAlreadyRegisteredError, host: ArgumentsHost): void {
    writeErrorResponse(
      host.switchToHttp().getResponse<Response>(),
      'EMAIL_ALREADY_REGISTERED',
    );
  }
}

function writeErrorResponse(response: Response, code: IdentityErrorCode): void {
  const { status, message } = identityErrorOutcomes[code];

  response.status(status).json({ error: { code, message } });
}
