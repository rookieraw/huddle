import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  ControlledOAuthProvider,
  jsonAnswer,
  ProviderName,
  providerEndpoints,
  providerNames,
  ScriptedAnswer,
  tokenGranted,
} from './support/controlled-oauth-provider';
import { applyPlaceholderIdentityEnvironment } from './support/placeholder-identity-environment';
import { createIdentityApp } from './support/identity-test-application';
import {
  distinctSorted,
  expectResponseAgreement,
  fetchDocument,
  OpenApiDocument,
  responseKey,
  Scenario,
} from './support/identity-response-agreement';
import { oauthUnreachableDatabaseAgreementResponses } from './support/identity-response-agreement-manifest';

// A pooled connection to this address is refused at once, so a sign-in finds
// the database unavailable once the provider has answered.
const unreachableDatabaseUrl = 'postgresql://nobody:nobody@127.0.0.1:1/none';

// The provider answers of a successful sign-in, up to the account lookup.
const providerSignIn: Record<ProviderName, ScriptedAnswer[]> = {
  google: [
    tokenGranted('google'),
    jsonAnswer('GET', providerEndpoints.google.profile, 200, {
      sub: 'google-sub-123',
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      email_verified: true,
    }),
  ],
  github: [
    tokenGranted('github'),
    jsonAnswer('GET', providerEndpoints.github.profile, 200, {
      id: 4242,
      login: 'adalovelace',
    }),
    jsonAnswer('GET', providerEndpoints.github.emails, 200, [
      { email: 'ada@example.com', primary: true, verified: true },
    ]),
  ],
};

// One application. This file sends OAuth requests, so it builds no other
// application: Passport's global registry keeps the strategies of the last
// application built. It needs no database: the documentation and the
// provider are served without one.
describe('Identity OpenAPI response agreement, OAuth with an unreachable database (e2e)', () => {
  let app: NestExpressApplication;
  let document: OpenApiDocument;
  let restoreEnvironment: () => void;
  let controlledProviders: Record<ProviderName, ControlledOAuthProvider>;

  const signIn = (provider: ProviderName) => {
    controlledProviders[provider].script(...providerSignIn[provider]);

    return request(app.getHttpServer())
      .get(`/auth/oauth/${provider}/callback`)
      .query({ code: 'provider-code' });
  };

  const scenarios: Scenario[] = [
    {
      name: 'Google callback reports an unavailable database',
      method: 'get',
      template: '/auth/oauth/google/callback',
      status: 503,
      perform: () => signIn('google'),
    },
    {
      name: 'GitHub callback reports an unavailable database',
      method: 'get',
      template: '/auth/oauth/github/callback',
      status: 503,
      perform: () => signIn('github'),
    },
  ];

  beforeAll(async () => {
    restoreEnvironment = applyPlaceholderIdentityEnvironment();
    // Its failures are intended, so Nest's error logging stays off.
    app = await createIdentityApp(unreachableDatabaseUrl, {
      documentation: true,
      logger: false,
    });
    document = await fetchDocument(app);
    controlledProviders = Object.fromEntries(
      providerNames.map((name) => [name, ControlledOAuthProvider.attach(name)]),
    ) as Record<ProviderName, ControlledOAuthProvider>;
  }, 60000);

  afterEach(() => {
    Object.values(controlledProviders).forEach((provider) =>
      provider.verifyAndReset(),
    );
  });

  afterAll(async () => {
    Object.values(controlledProviders).forEach((provider) => provider.detach());
    await app.close();
    restoreEnvironment();
  });

  it.each(scenarios)('$name', (scenario) =>
    expectResponseAgreement(document, scenario),
  );

  it('arranges exactly the responses its manifest entry declares', () => {
    expect(distinctSorted(scenarios.map(responseKey))).toEqual(
      distinctSorted(oauthUnreachableDatabaseAgreementResponses),
    );
  });
});
