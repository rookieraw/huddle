import { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  ControlledOAuthProvider,
  ProviderName,
  providerEndpoints,
  providerNames,
  signInAnswers,
  tokenGranted,
} from './support/controlled-oauth-provider';
import { applyPlaceholderIdentityEnvironment } from './support/placeholder-identity-environment';
import {
  createIdentityApp,
  identityUserFlows,
  startIdentityDatabase,
} from './support/identity-test-application';
import {
  distinctSorted,
  documentedIdentityResponses,
  expectResponseAgreement,
  fetchDocument,
  OpenApiDocument,
  responseKey,
  Scenario,
} from './support/identity-response-agreement';
import {
  failingDatabaseAgreementResponses,
  healthyAgreementResponses,
  notArrangeableResponses,
  oauthUnreachableDatabaseAgreementResponses,
} from './support/identity-response-agreement-manifest';

// One healthy application. This file sends OAuth requests, so it builds no
// other application: Passport's global registry keeps the strategies of the
// last application built.
describe('Identity OpenAPI response agreement (e2e)', () => {
  let container: StartedPostgreSqlContainer;
  let app: NestExpressApplication;
  let document: OpenApiDocument;
  let restoreEnvironment: () => void;
  let controlledProviders: Record<ProviderName, ControlledOAuthProvider>;

  const api = () => request(app.getHttpServer());
  const { password, nextEmail, registerUser, verifiedUser, loggedInUser } =
    identityUserFlows(api, 'agreement');

  const callbackWithCode = (provider: ProviderName) =>
    api()
      .get(`/auth/oauth/${provider}/callback`)
      .query({ code: 'provider-code' });

  // A new provider account with a new email, so each sign-in creates a user.
  const newUserSignInCallback = (provider: ProviderName) => {
    const email = nextEmail();
    controlledProviders[provider].script(
      ...signInAnswers(provider, { id: email, email }),
    );

    return callbackWithCode(provider);
  };

  // A provider profile that is not JSON: the strategy cannot parse it, an
  // unexpected failure.
  const unparseableProfileCallback = (provider: ProviderName) => {
    controlledProviders[provider].script(tokenGranted(provider), {
      method: 'GET',
      url: providerEndpoints[provider].profile,
      status: 200,
      body: 'not a profile',
    });

    return callbackWithCode(provider);
  };

  const scenarios: Scenario[] = [
    {
      name: 'register succeeds',
      method: 'post',
      template: '/auth/register',
      status: 201,
      perform: () =>
        api().post('/auth/register').send({
          email: nextEmail(),
          password,
          displayName: 'Ada Lovelace',
        }),
    },
    {
      name: 'verify succeeds',
      method: 'get',
      template: '/auth/verify',
      status: 200,
      perform: async () => {
        const user = await registerUser();

        return api()
          .get('/auth/verify')
          .query({ token: user.verificationToken });
      },
    },
    {
      name: 'login succeeds',
      method: 'post',
      template: '/auth/login',
      status: 200,
      perform: async () => {
        const user = await verifiedUser();

        return api()
          .post('/auth/login')
          .send({ email: user.email, password: user.password });
      },
    },
    {
      name: 'refresh succeeds',
      method: 'post',
      template: '/auth/refresh',
      status: 200,
      perform: async () => {
        const user = await loggedInUser();

        return api()
          .post('/auth/refresh')
          .send({ refreshToken: user.refreshToken });
      },
    },
    {
      name: 'logout succeeds',
      method: 'post',
      template: '/auth/logout',
      status: 204,
      perform: async () => {
        const user = await loggedInUser();

        return api()
          .post('/auth/logout')
          .set('Authorization', `Bearer ${user.accessToken}`)
          .send({ refreshToken: user.refreshToken });
      },
    },
    {
      name: 'Google start redirects the browser',
      method: 'get',
      template: '/auth/oauth/google',
      status: 302,
      perform: () => api().get('/auth/oauth/google'),
    },
    {
      name: 'GitHub start redirects the browser',
      method: 'get',
      template: '/auth/oauth/github',
      status: 302,
      perform: () => api().get('/auth/oauth/github'),
    },
    {
      name: 'Google callback signs in a new user',
      method: 'get',
      template: '/auth/oauth/google/callback',
      status: 200,
      perform: () => newUserSignInCallback('google'),
    },
    {
      name: 'GitHub callback signs in a new user',
      method: 'get',
      template: '/auth/oauth/github/callback',
      status: 200,
      perform: () => newUserSignInCallback('github'),
    },
    {
      name: 'current user succeeds',
      method: 'get',
      template: '/users/me',
      status: 200,
      perform: async () => {
        const user = await loggedInUser();

        return api()
          .get('/users/me')
          .set('Authorization', `Bearer ${user.accessToken}`);
      },
    },
    {
      name: 'register rejects an invalid request',
      method: 'post',
      template: '/auth/register',
      status: 400,
      perform: () =>
        api()
          .post('/auth/register')
          .send({ email: 'not-an-email', password, displayName: 'Ada' }),
    },
    {
      name: 'register rejects an email that is already registered',
      method: 'post',
      template: '/auth/register',
      status: 409,
      perform: async () => {
        const user = await registerUser();

        return api()
          .post('/auth/register')
          .send({ email: user.email, password, displayName: 'Ada Lovelace' });
      },
    },
    {
      name: 'verify rejects an invalid request',
      method: 'get',
      template: '/auth/verify',
      status: 400,
      perform: () => api().get('/auth/verify'),
    },
    {
      name: 'verify rejects an unknown token',
      method: 'get',
      template: '/auth/verify',
      status: 400,
      perform: () =>
        api().get('/auth/verify').query({ token: 'unknown-token' }),
    },
    {
      name: 'login rejects an invalid request',
      method: 'post',
      template: '/auth/login',
      status: 400,
      perform: () =>
        api().post('/auth/login').send({ email: 'not-an-email', password }),
    },
    {
      name: 'login rejects a wrong password',
      method: 'post',
      template: '/auth/login',
      status: 401,
      perform: async () => {
        const user = await verifiedUser();

        return api()
          .post('/auth/login')
          .send({ email: user.email, password: 'a-different-password' });
      },
    },
    {
      name: 'login rejects an email that is not verified',
      method: 'post',
      template: '/auth/login',
      status: 403,
      perform: async () => {
        const user = await registerUser();

        return api()
          .post('/auth/login')
          .send({ email: user.email, password: user.password });
      },
    },
    {
      name: 'refresh rejects an invalid request',
      method: 'post',
      template: '/auth/refresh',
      status: 400,
      perform: () => api().post('/auth/refresh').send({}),
    },
    {
      name: 'refresh rejects an unknown refresh token',
      method: 'post',
      template: '/auth/refresh',
      status: 401,
      perform: () =>
        api()
          .post('/auth/refresh')
          .send({ refreshToken: 'unknown-refresh-token' }),
    },
    {
      name: 'logout rejects an invalid request',
      method: 'post',
      template: '/auth/logout',
      status: 400,
      perform: async () => {
        const user = await loggedInUser();

        return api()
          .post('/auth/logout')
          .set('Authorization', `Bearer ${user.accessToken}`)
          .send({});
      },
    },
    {
      name: 'logout rejects a request without an access token',
      method: 'post',
      template: '/auth/logout',
      status: 401,
      perform: () =>
        api().post('/auth/logout').send({ refreshToken: 'any-refresh-token' }),
    },
    {
      name: 'logout rejects a refresh token that belongs to another user',
      method: 'post',
      template: '/auth/logout',
      status: 403,
      perform: async () => {
        const user = await loggedInUser();
        const other = await loggedInUser();

        return api()
          .post('/auth/logout')
          .set('Authorization', `Bearer ${user.accessToken}`)
          .send({ refreshToken: other.refreshToken });
      },
    },
    {
      name: 'Google start rejects a provider result',
      method: 'get',
      template: '/auth/oauth/google',
      status: 401,
      perform: () =>
        api().get('/auth/oauth/google').query({ error: 'access_denied' }),
    },
    {
      name: 'GitHub start rejects a provider result',
      method: 'get',
      template: '/auth/oauth/github',
      status: 401,
      perform: () =>
        api().get('/auth/oauth/github').query({ error: 'access_denied' }),
    },
    {
      name: 'Google callback rejects a denied authorization',
      method: 'get',
      template: '/auth/oauth/google/callback',
      status: 401,
      perform: () =>
        api()
          .get('/auth/oauth/google/callback')
          .query({ error: 'access_denied' }),
    },
    {
      name: 'Google callback rejects a provider error',
      method: 'get',
      template: '/auth/oauth/google/callback',
      status: 401,
      perform: () =>
        api()
          .get('/auth/oauth/google/callback')
          .query({ error: 'server_error' }),
    },
    {
      name: 'Google callback reports an unparseable provider profile as an unexpected failure',
      method: 'get',
      template: '/auth/oauth/google/callback',
      status: 500,
      perform: () => unparseableProfileCallback('google'),
    },
    {
      name: 'GitHub callback rejects a denied authorization',
      method: 'get',
      template: '/auth/oauth/github/callback',
      status: 401,
      perform: () =>
        api()
          .get('/auth/oauth/github/callback')
          .query({ error: 'access_denied' }),
    },
    {
      name: 'GitHub callback rejects a provider error',
      method: 'get',
      template: '/auth/oauth/github/callback',
      status: 401,
      perform: () =>
        api()
          .get('/auth/oauth/github/callback')
          .query({ error: 'server_error' }),
    },
    {
      name: 'GitHub callback reports an unparseable provider profile as an unexpected failure',
      method: 'get',
      template: '/auth/oauth/github/callback',
      status: 500,
      perform: () => unparseableProfileCallback('github'),
    },
    {
      name: 'current user rejects a request without an access token',
      method: 'get',
      template: '/users/me',
      status: 401,
      perform: () => api().get('/users/me'),
    },
  ];

  beforeAll(async () => {
    restoreEnvironment = applyPlaceholderIdentityEnvironment();
    container = await startIdentityDatabase();
    // Its 500 scenarios are intended, so Nest's error logging stays off.
    app = await createIdentityApp(container.getConnectionUri(), {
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
    await container.stop();
    restoreEnvironment();
  });

  it.each(scenarios)('$name', (scenario) =>
    expectResponseAgreement(document, scenario),
  );

  it('arranges exactly the responses its manifest entry declares', () => {
    expect(distinctSorted(scenarios.map(responseKey))).toEqual(
      distinctSorted(healthyAgreementResponses),
    );
  });

  it('together with the other agreement files, arranges every documented Identity response except the named exceptions', () => {
    const arranged = [
      ...healthyAgreementResponses,
      ...failingDatabaseAgreementResponses,
      ...oauthUnreachableDatabaseAgreementResponses,
    ];
    const notArrangeable = Object.keys(notArrangeableResponses);

    expect(notArrangeable.filter((key) => arranged.includes(key))).toEqual([]);
    expect(distinctSorted([...arranged, ...notArrangeable])).toEqual(
      distinctSorted(documentedIdentityResponses(document)),
    );
  });
});
