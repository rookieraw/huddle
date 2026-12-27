import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpServer,
  HttpStatus,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/**
 * Answers requests that no Context error handling answers: those rejected
 * before routing, and failures on routes without Context error handling.
 * Route-scoped Context filters take precedence over this global filter.
 *
 * It declares no constructor: Nest resolves the HTTP adapter through the
 * inherited `httpAdapterHost` property.
 */
@Catch()
export class ApiFallbackExceptionFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    const outcome = outcomeFor(statusOf(exception));

    if (outcome === undefined) {
      super.catch(exception, host);
      return;
    }

    this.replyWith(host, outcome);
  }

  private replyWith(host: ArgumentsHost, outcome: FallbackOutcome): void {
    const applicationRef = (this.applicationRef ??
      this.httpAdapterHost?.httpAdapter) as HttpServer;
    const response: unknown = host.getArgByIndex(1);

    if (applicationRef.isHeadersSent(response)) {
      applicationRef.end(response);
      return;
    }

    for (const [name, value] of Object.entries(outcome.headers ?? {})) {
      applicationRef.setHeader(response, name, value);
    }

    applicationRef.reply(
      response,
      { error: { code: outcome.code, message: outcome.message } },
      outcome.status,
    );
  }
}

type FallbackOutcome = {
  status: HttpStatus;
  code: string;
  message: string;
  headers?: Readonly<Record<string, string>>;
};

// Outcomes by the status the exception carries, as `http.md` → Requests
// Rejected Before Routing classifies them.
const OUTCOMES = new Map<HttpStatus, FallbackOutcome>([
  [
    HttpStatus.BAD_REQUEST,
    {
      status: HttpStatus.BAD_REQUEST,
      code: 'VALIDATION_FAILED',
      message: 'Request validation failed.',
    },
  ],
  [
    HttpStatus.NOT_FOUND,
    {
      status: HttpStatus.NOT_FOUND,
      code: 'RESOURCE_NOT_FOUND',
      message: 'Resource was not found.',
    },
  ],
  [
    HttpStatus.PAYLOAD_TOO_LARGE,
    {
      status: HttpStatus.PAYLOAD_TOO_LARGE,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request body is too large.',
    },
  ],
  [
    HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    {
      status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Request content type, charset or encoding is not supported.',
      // The content codings installed body-parser inflates.
      headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    },
  ],
]);

/**
 * The outcome for a status: its own row, else `400 VALIDATION_FAILED` for
 * any other client error status.
 */
function outcomeFor(
  status: HttpStatus | undefined,
): FallbackOutcome | undefined {
  if (status === undefined) {
    return undefined;
  }

  const outcome = OUTCOMES.get(status);

  if (outcome !== undefined) {
    return outcome;
  }

  return status >= HttpStatus.BAD_REQUEST &&
    status < HttpStatus.INTERNAL_SERVER_ERROR
    ? OUTCOMES.get(HttpStatus.BAD_REQUEST)
    : undefined;
}

/**
 * The status an exception carries: an HttpException's status, or another
 * error's numeric `status` (else `statusCode`) property, as body-parser and
 * http-errors set it.
 */
function statusOf(exception: unknown): HttpStatus | undefined {
  if (exception instanceof HttpException) {
    return exception.getStatus();
  }

  if (typeof exception !== 'object' || exception === null) {
    return undefined;
  }

  const { status, statusCode } = exception as {
    status?: unknown;
    statusCode?: unknown;
  };
  const value = status ?? statusCode;

  return typeof value === 'number' ? value : undefined;
}
