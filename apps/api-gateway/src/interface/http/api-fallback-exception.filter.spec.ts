import {
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type HttpServer,
} from '@nestjs/common';
import { ApiFallbackExceptionFilter } from './api-fallback-exception.filter';

// How the handler reads the status an error carries, and what it does when
// there is no usable status: cases no real request produces. The e2e suite
// requests-rejected-before-routing proves each client error outcome,
// precedence, and reach through the real Express and Nest composition.

// A stub HTTP adapter with the four methods the handler, and Nest's default
// handling it delegates to, write through. The request has no matched route.
function createFilter() {
  const adapter = {
    isHeadersSent: jest.fn().mockReturnValue(false),
    reply: jest.fn(),
    setHeader: jest.fn(),
    end: jest.fn(),
  };
  const request = {};
  const response = {};
  const host = {
    getType: () => 'http',
    getArgByIndex: (index: number) => [request, response][index],
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;

  return {
    filter: new ApiFallbackExceptionFilter(adapter as unknown as HttpServer),
    adapter,
    host,
    response,
  };
}

const withStatus = (property: 'status' | 'statusCode', value: unknown) =>
  Object.assign(new Error('library message text'), { [property]: value });

describe('ApiFallbackExceptionFilter', () => {
  let errorLog: jest.SpyInstance;
  let warnLog: jest.SpyInstance;
  let infoLog: jest.SpyInstance;

  // Each Error entry with the context of the Logger that wrote it.
  const errorEntries = () =>
    errorLog.mock.calls.map((args: unknown[], index) => ({
      context: (errorLog.mock.contexts[index] as { context?: string }).context,
      args,
    }));

  beforeEach(() => {
    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    warnLog = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    infoLog = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('the status an error carries', () => {
    // body-parser errors set both properties, so no e2e case reaches this.
    it('reads statusCode when status is absent: 422 → VALIDATION_FAILED, unlogged', () => {
      const { filter, adapter, host, response } = createFilter();

      filter.catch(withStatus('statusCode', 422), host);

      expect(adapter.reply).toHaveBeenCalledTimes(1);
      expect(adapter.reply).toHaveBeenCalledWith(
        response,
        {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Request validation failed.',
          },
        },
        HttpStatus.BAD_REQUEST,
      );
      expect(adapter.setHeader).not.toHaveBeenCalled();
      expect(errorLog).not.toHaveBeenCalled();
      expect(warnLog).not.toHaveBeenCalled();
      expect(infoLog).not.toHaveBeenCalled();
    });

    it.each([
      {
        situation: 'a 5xx HttpException',
        exception: new HttpException('library message text', 503),
        typeNames: 'HttpException',
      },
      {
        situation: 'an error with status 302',
        exception: withStatus('status', 302),
        typeNames: 'Error',
      },
      {
        situation: 'an error with status 600',
        exception: withStatus('status', 600),
        typeNames: 'Error',
      },
      {
        situation: 'an error with a non-integer status 450.5',
        exception: withStatus('status', 450.5),
        typeNames: 'Error',
      },
      {
        situation: "an error with the string status '404'",
        exception: withStatus('status', '404'),
        typeNames: 'Error',
      },
      {
        situation: 'an error with a cause chain',
        exception: new Error('library message text', {
          cause: new TypeError('library message text'),
        }),
        typeNames: 'Error <- TypeError',
      },
    ])(
      'answers $situation with INTERNAL_ERROR, logged once at Error with its class names, located before routing',
      ({ exception, typeNames }) => {
        const { filter, adapter, host, response } = createFilter();

        filter.catch(exception, host);

        expect(adapter.reply).toHaveBeenCalledTimes(1);
        expect(adapter.reply).toHaveBeenCalledWith(
          response,
          {
            error: {
              code: 'INTERNAL_ERROR',
              message: 'An unexpected error occurred.',
            },
          },
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
        expect(adapter.setHeader).not.toHaveBeenCalled();
        expect(errorEntries()).toEqual([
          {
            context: 'ApiFallbackExceptionFilter',
            args: [`INTERNAL_ERROR in before routing: ${typeNames}`],
          },
        ]);
        expect(warnLog).not.toHaveBeenCalled();
        expect(infoLog).not.toHaveBeenCalled();
      },
    );
  });
});
