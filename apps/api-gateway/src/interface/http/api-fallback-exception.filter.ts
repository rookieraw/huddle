import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpServer,
  HttpStatus,
  Logger,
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
  private readonly logger = new Logger(ApiFallbackExceptionFilter.name);

  override catch(exception: unknown, host: ArgumentsHost): void {
    const outcome = outcomeFor(statusOf(exception));

    // Only names and a location: messages may carry request values or
    // library text.
    if (outcome === INTERNAL_ERROR) {
      this.logger.error(
        `${outcome.code} in ${locationOf(host)}: ${typeNamesOf(exception)}`,
      );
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

// The outcomes, with the shared messages of `http.md` → Shared Error Codes
// and Status Mappings.
const VALIDATION_FAILED: FallbackOutcome = {
  status: HttpStatus.BAD_REQUEST,
  code: 'VALIDATION_FAILED',
  message: 'Request validation failed.',
};

const RESOURCE_NOT_FOUND: FallbackOutcome = {
  status: HttpStatus.NOT_FOUND,
  code: 'RESOURCE_NOT_FOUND',
  message: 'Resource was not found.',
};

const PAYLOAD_TOO_LARGE: FallbackOutcome = {
  status: HttpStatus.PAYLOAD_TOO_LARGE,
  code: 'PAYLOAD_TOO_LARGE',
  message: 'Request body is too large.',
};

const UNSUPPORTED_MEDIA_TYPE: FallbackOutcome = {
  status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
  code: 'UNSUPPORTED_MEDIA_TYPE',
  message: 'Request content type, charset or encoding is not supported.',
  // The content codings installed body-parser inflates.
  headers: { 'Accept-Encoding': 'gzip, deflate, br' },
};

const INTERNAL_ERROR: FallbackOutcome = {
  status: HttpStatus.INTERNAL_SERVER_ERROR,
  code: 'INTERNAL_ERROR',
  message: 'An unexpected error occurred.',
};

// Outcomes by the status the exception carries, as `http.md` → Requests
// Rejected Before Routing classifies them.
const OUTCOMES = new Map<HttpStatus, FallbackOutcome>([
  [HttpStatus.BAD_REQUEST, VALIDATION_FAILED],
  [HttpStatus.NOT_FOUND, RESOURCE_NOT_FOUND],
  [HttpStatus.PAYLOAD_TOO_LARGE, PAYLOAD_TOO_LARGE],
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE, UNSUPPORTED_MEDIA_TYPE],
]);

/**
 * The outcome for a status: its own row, else `400 VALIDATION_FAILED` for any
 * other client error status, else `500 INTERNAL_ERROR` for a server error
 * status or no status at all.
 */
function outcomeFor(status: HttpStatus | undefined): FallbackOutcome {
  if (status === undefined) {
    return INTERNAL_ERROR;
  }

  return (
    OUTCOMES.get(status) ??
    (status < HttpStatus.INTERNAL_SERVER_ERROR
      ? VALIDATION_FAILED
      : INTERNAL_ERROR)
  );
}

/**
 * The status an exception carries: an HttpException's status, or another
 * error's `status` (else `statusCode`) property, as body-parser and
 * http-errors set it. Only an integer from 400 to 599 counts; any other value
 * counts as no status.
 */
function statusOf(exception: unknown): HttpStatus | undefined {
  const value = carriedStatusOf(exception);

  return isErrorStatus(value) ? value : undefined;
}

function carriedStatusOf(exception: unknown): unknown {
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

  return status ?? statusCode;
}

function isErrorStatus(value: unknown): value is HttpStatus {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 400 &&
    value <= 599
  );
}

/**
 * The matched route's method and path template, such as `GET /`, else
 * `before routing`. Never the requested URL, which may carry request values.
 */
function locationOf(host: ArgumentsHost): string {
  const request = host
    .switchToHttp()
    .getRequest<{ method?: unknown; route?: { path?: unknown } }>();
  const path = request.route?.path;

  return typeof request.method === 'string' && typeof path === 'string'
    ? `${request.method} ${path}`
    : 'before routing';
}

/**
 * The class names of an error and of the errors along its cause chain, each
 * once, joined by " <- ". A value that is not an error is named by its type.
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
