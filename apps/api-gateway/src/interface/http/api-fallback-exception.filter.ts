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
    if (statusOf(exception) === HttpStatus.NOT_FOUND) {
      this.replyWith(host, HttpStatus.NOT_FOUND, {
        error: {
          code: 'RESOURCE_NOT_FOUND',
          message: 'Resource was not found.',
        },
      });
      return;
    }

    super.catch(exception, host);
  }

  private replyWith(host: ArgumentsHost, status: number, body: object): void {
    const applicationRef = (this.applicationRef ??
      this.httpAdapterHost?.httpAdapter) as HttpServer;
    const response: unknown = host.getArgByIndex(1);

    if (applicationRef.isHeadersSent(response)) {
      applicationRef.end(response);
      return;
    }

    applicationRef.reply(response, body, status);
  }
}

function statusOf(exception: unknown): HttpStatus | undefined {
  return exception instanceof HttpException ? exception.getStatus() : undefined;
}
