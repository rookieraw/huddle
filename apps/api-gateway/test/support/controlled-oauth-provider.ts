import { EventEmitter } from 'node:events';
import https from 'node:https';
import path from 'node:path';

// A test-only stand-in for the OAuth providers' HTTP endpoints. It replaces
// only the HTTP exchange of a strategy's OAuth2 client (`oauth` 0.10.2
// `OAuth2.prototype._executeRequest`): the client's own request building and
// response handling, passport-oauth2, the provider strategies' parsing, and
// everything from Passport inward stay real. It depends on those library
// internals (passport-oauth2 1.8.0, `oauth` 0.10.2), so an upgrade that
// changes them breaks the tests loudly instead of silently.
//
// Strategies register in Passport's global registry when they are built, and
// the last application built wins. A spec file that sends OAuth requests must
// therefore build exactly one Nest application.
//
// Never script a body that throws inside a library response callback (a
// malformed GitHub email list, or a profile that parses to a non-object such
// as `null`). In production that throw is uncaught and ends the process.

export type ScriptedAnswer = {
  method: 'GET' | 'POST';
  /** Protocol, host, and path, without the query string. */
  url: string;
  status: number;
  body: string;
};

export type ProviderRequest = {
  method: string;
  url: string;
  body: string;
};

export const providerEndpoints = {
  google: {
    token: 'https://www.googleapis.com/oauth2/v4/token',
    profile: 'https://www.googleapis.com/oauth2/v3/userinfo',
  },
  github: {
    token: 'https://github.com/login/oauth/access_token',
    profile: 'https://api.github.com/user',
    emails: 'https://api.github.com/user/emails',
  },
} as const;

export type ProviderName = keyof typeof providerEndpoints;

/** Every provider the controlled provider can stand in for. */
export const providerNames = Object.keys(providerEndpoints) as ProviderName[];

export class ControlledOAuthProvider {
  private readonly scriptedAnswers: PendingAnswer[] = [];
  private readonly providerRequests: ProviderRequest[] = [];
  private readonly unscriptedRequests: ProviderRequest[] = [];

  private constructor(
    private readonly oauth2Client: OAuth2Client,
    private readonly originalExecuteRequest: ExecuteRequest,
  ) {}

  /**
   * Takes over the HTTP exchange of the named strategy registered in
   * Passport. Call it after the application is initialized.
   */
  static attach(provider: ProviderName): ControlledOAuthProvider {
    const oauth2Client = loadPassport()._strategy(provider)?._oauth2;

    if (!oauth2Client || typeof oauth2Client._executeRequest !== 'function') {
      throw new Error(
        `No '${provider}' strategy with an OAuth2 client is registered in Passport.`,
      );
    }

    const originalExecuteRequest = oauth2Client._executeRequest;
    const controlledProvider = new ControlledOAuthProvider(
      oauth2Client,
      originalExecuteRequest,
    );

    oauth2Client._executeRequest = (
      httpLibrary,
      options,
      postBody,
      callback,
    ) => {
      const fakeLibrary = {
        request: (requestOptions: RequestOptions) =>
          controlledProvider.openRequest(httpLibrary, requestOptions),
      };

      originalExecuteRequest.call(
        oauth2Client,
        fakeLibrary,
        options,
        postBody,
        callback,
      );
    };

    return controlledProvider;
  }

  /** Adds answers; each is used once, by the first request that matches. */
  script(...answers: ScriptedAnswer[]): this {
    this.scriptedAnswers.push(
      ...answers.map((answer) => ({ answer, used: false })),
    );

    return this;
  }

  /** The requests received since the last reset. */
  get receivedRequests(): readonly ProviderRequest[] {
    return this.providerRequests;
  }

  /**
   * Fails on any request without a scripted answer and on any scripted answer
   * left unused, then clears the script and the recorded requests.
   */
  verifyAndReset(): void {
    const unusedAnswerLabels = this.scriptedAnswers
      .filter((pending) => !pending.used)
      .map(({ answer }) => describeRequest(answer));
    const unscriptedRequestLabels =
      this.unscriptedRequests.map(describeRequest);

    this.scriptedAnswers.length = 0;
    this.providerRequests.length = 0;
    this.unscriptedRequests.length = 0;

    if (unusedAnswerLabels.length > 0 || unscriptedRequestLabels.length > 0) {
      throw new Error(
        `Controlled OAuth provider: unscripted requests [${unscriptedRequestLabels.join(', ')}]; unused answers [${unusedAnswerLabels.join(', ')}].`,
      );
    }
  }

  /** Restores the client's real HTTP exchange. */
  detach(): void {
    this.oauth2Client._executeRequest = this.originalExecuteRequest;
  }

  private openRequest(
    httpLibrary: unknown,
    options: RequestOptions,
  ): FakeClientRequest {
    const clientRequest = new FakeClientRequest((body) => {
      const providerRequest: ProviderRequest = {
        method: options.method,
        url: requestUrl(httpLibrary, options),
        body,
      };
      const pending = this.scriptedAnswers.find(
        ({ answer, used }) =>
          !used &&
          answer.method === providerRequest.method &&
          answer.url === providerRequest.url,
      );

      this.providerRequests.push(providerRequest);

      if (!pending) {
        this.unscriptedRequests.push(providerRequest);
        emitLater(() =>
          clientRequest.emit(
            'error',
            new Error('The controlled OAuth provider has no answer scripted.'),
          ),
        );

        return;
      }

      pending.used = true;
      respond(clientRequest, pending.answer);
    });

    return clientRequest;
  }
}

/** A token endpoint answer that grants an access token. */
export function tokenGranted(provider: ProviderName): ScriptedAnswer {
  return {
    method: 'POST',
    url: providerEndpoints[provider].token,
    status: 200,
    body: JSON.stringify({
      access_token: `${provider}-provider-access-token`,
      token_type: 'Bearer',
    }),
  };
}

/** A JSON answer from a provider endpoint. */
export function jsonAnswer(
  method: ScriptedAnswer['method'],
  url: string,
  status: number,
  value: unknown,
): ScriptedAnswer {
  return { method, url, status, body: JSON.stringify(value) };
}

/**
 * The provider answers of a successful sign-in, up to Identity's account
 * lookup: a granted token, then the given account with an email the provider
 * has verified.
 */
export function signInAnswers(
  provider: ProviderName,
  account: { id: string; email: string },
): ScriptedAnswer[] {
  if (provider === 'google') {
    return [
      tokenGranted('google'),
      jsonAnswer('GET', providerEndpoints.google.profile, 200, {
        sub: account.id,
        name: 'Ada Lovelace',
        email: account.email,
        email_verified: true,
      }),
    ];
  }

  return [
    tokenGranted('github'),
    jsonAnswer('GET', providerEndpoints.github.profile, 200, {
      id: account.id,
      login: 'adalovelace',
    }),
    jsonAnswer('GET', providerEndpoints.github.emails, 200, [
      { email: account.email, primary: true, verified: true },
    ]),
  ];
}

type PendingAnswer = { answer: ScriptedAnswer; used: boolean };

type RequestOptions = {
  host: string;
  port?: number | string;
  path: string;
  method: string;
};

type ExecuteRequest = (
  httpLibrary: unknown,
  options: RequestOptions,
  postBody: unknown,
  callback: unknown,
) => void;

type OAuth2Client = { _executeRequest: ExecuteRequest };

type PassportRegistry = {
  _strategy(name: string): { _oauth2?: OAuth2Client } | undefined;
};

/**
 * Loads `passport` through Jest's module registry, from the same location
 * `@nestjs/passport` resolves it, so it is the instance Identity's
 * strategies registered in.
 */
function loadPassport(): PassportRegistry {
  const identityEntry = require.resolve('@huddle/identity');
  const nestPassportEntry = require.resolve('@nestjs/passport', {
    paths: [path.dirname(identityEntry)],
  });
  const passportEntry = require.resolve('passport', {
    paths: [path.dirname(nestPassportEntry)],
  });

  return jest.requireActual<PassportRegistry>(passportEntry);
}

class FakeClientRequest extends EventEmitter {
  private body = '';

  constructor(private readonly onEnd: (body: string) => void) {
    super();
  }

  write(chunk: unknown): void {
    this.body += String(chunk);
  }

  end(): void {
    this.onEnd(this.body);
  }
}

function describeRequest({
  method,
  url,
}: Pick<ProviderRequest, 'method' | 'url'>): string {
  return `${method} ${url}`;
}

function requestUrl(httpLibrary: unknown, options: RequestOptions): string {
  const secure = httpLibrary === https;
  const defaultPort = secure ? 443 : 80;
  const port =
    options.port === undefined || Number(options.port) === defaultPort
      ? ''
      : `:${options.port}`;
  const [pathname] = options.path.split('?');

  return `${secure ? 'https' : 'http'}://${options.host}${port}${pathname}`;
}

// A real socket answers on a later turn of the event loop. passport-oauth2
// runs the state check inside a try/catch, and its state store calls back
// synchronously, so a synchronous answer would turn a throw inside a response
// callback into a handled error.
function emitLater(emit: () => void): void {
  setImmediate(emit);
}

function respond(
  clientRequest: FakeClientRequest,
  answer: ScriptedAnswer,
): void {
  const response = Object.assign(new EventEmitter(), {
    statusCode: answer.status,
  });

  emitLater(() => {
    clientRequest.emit('response', response);
    emitLater(() => {
      response.emit('data', answer.body);
      response.emit('end');
    });
  });
}
