import { CHAT_PRISMA_CLIENT } from '@huddle/chat';
import {
  AUTHENTICATION_API,
  DIRECTORY_API,
  InvalidAccessTokenError,
  PROFILE_QUERY_API,
} from '@huddle/identity';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { ApiValidationPipe } from '../src/interface/http/api-validation.pipe';

type OutgoingContactRequestsErrorBody = {
  error: {
    code: string;
    message: string;
    details?: Array<{
      field: string;
      message: string;
    }>;
  };
};

const limitValidationDetail = {
  field: 'limit',
  message: 'limit must be an integer from 1 to 50.',
};

const cursorValidationDetail = {
  field: 'cursor',
  message: 'cursor must be a valid cursor.',
};

type OutgoingContactRequestsBody = {
  items: Array<{
    id: string;
    recipientId: string;
    displayName: string | null;
    status: string;
  }>;
  nextCursor: string | null;
};

describe('Outgoing Contact requests (e2e)', () => {
  let app: INestApplication<App>;

  const verifyAccessToken = jest.fn();
  const userExists = jest.fn();
  const getProfiles = jest.fn();
  const findMany = jest.fn();

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AUTHENTICATION_API)
      .useValue({ verifyAccessToken })
      .overrideProvider(DIRECTORY_API)
      .useValue({ userExists })
      .overrideProvider(PROFILE_QUERY_API)
      .useValue({ getProfiles })
      .overrideProvider(CHAT_PRISMA_CLIENT)
      .useValue({ contactRelationship: { findMany } })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ApiValidationPipe());
    await app.init();
  });

  beforeEach(() => {
    verifyAccessToken.mockReset().mockResolvedValue({
      userId: 'user-requester',
      expiresAt: new Date('2030-01-01T00:00:00.000Z'),
    });
    userExists.mockReset();
    getProfiles.mockReset().mockResolvedValue({
      profiles: [],
      missingUserIds: [],
    });
    findMany.mockReset().mockResolvedValue([]);
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists pending outgoing requests with recipient display names through the authenticated HTTP route', async () => {
    findMany.mockResolvedValueOnce([
      {
        id: 'relationship-1',
        requesterId: 'user-requester',
        recipientId: 'user-recipient-1',
        status: 'pending',
      },
      {
        id: 'relationship-2',
        requesterId: 'user-requester',
        recipientId: 'user-recipient-2',
        status: 'pending',
      },
    ]);
    getProfiles.mockResolvedValueOnce({
      profiles: [
        { userId: 'user-recipient-2', displayName: 'Bob' },
        { userId: 'user-recipient-1', displayName: 'Alice' },
      ],
      missingUserIds: [],
    });

    const response = await request(app.getHttpServer())
      .get('/contact-requests/outgoing')
      .set('Authorization', 'Bearer access-token')
      .expect(200);
    const body = response.body as OutgoingContactRequestsBody;

    expect(body).toEqual({
      items: [
        {
          id: 'relationship-1',
          recipientId: 'user-recipient-1',
          displayName: 'Alice',
          status: 'pending',
        },
        {
          id: 'relationship-2',
          recipientId: 'user-recipient-2',
          displayName: 'Bob',
          status: 'pending',
        },
      ],
      nextCursor: null,
    });
    expect(verifyAccessToken).toHaveBeenCalledWith('access-token');
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({
      where: { requesterId: 'user-requester', status: 'pending' },
      orderBy: { id: 'asc' },
      take: 21,
    });
    expect(getProfiles).toHaveBeenCalledTimes(1);
    expect(getProfiles).toHaveBeenCalledWith([
      'user-recipient-1',
      'user-recipient-2',
    ]);
    expect(userExists).not.toHaveBeenCalled();
  });

  it('returns an empty page without a profile lookup when nothing is pending', async () => {
    const response = await request(app.getHttpServer())
      .get('/contact-requests/outgoing')
      .set('Authorization', 'Bearer access-token')
      .expect(200);
    const body = response.body as OutgoingContactRequestsBody;

    expect(body).toEqual({ items: [], nextCursor: null });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(getProfiles).not.toHaveBeenCalled();
  });

  it('serializes a recipient without a profile as a null displayName', async () => {
    findMany.mockResolvedValueOnce([
      {
        id: 'relationship-1',
        requesterId: 'user-requester',
        recipientId: 'user-recipient-missing',
        status: 'pending',
      },
    ]);
    getProfiles.mockResolvedValueOnce({
      profiles: [],
      missingUserIds: ['user-recipient-missing'],
    });

    const response = await request(app.getHttpServer())
      .get('/contact-requests/outgoing')
      .set('Authorization', 'Bearer access-token')
      .expect(200);
    const body = response.body as OutgoingContactRequestsBody;

    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toHaveProperty('displayName', null);
    expect(body.items[0]).toEqual({
      id: 'relationship-1',
      recipientId: 'user-recipient-missing',
      displayName: null,
      status: 'pending',
    });
  });

  it('ignores client-supplied actor query values and scopes to the verified user', async () => {
    const response = await request(app.getHttpServer())
      .get('/contact-requests/outgoing')
      .query({ requesterId: 'user-other', userId: 'user-other' })
      .set('Authorization', 'Bearer access-token')
      .expect(200);
    const body = response.body as OutgoingContactRequestsBody;

    expect(body).toEqual({ items: [], nextCursor: null });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({
      where: { requesterId: 'user-requester', status: 'pending' },
      orderBy: { id: 'asc' },
      take: 21,
    });
  });

  it('pages with limit and continues strictly after the returned cursor', async () => {
    findMany.mockResolvedValueOnce([
      {
        id: 'relationship-1',
        requesterId: 'user-requester',
        recipientId: 'user-recipient-1',
        status: 'pending',
      },
      {
        id: 'relationship-2',
        requesterId: 'user-requester',
        recipientId: 'user-recipient-2',
        status: 'pending',
      },
    ]);
    getProfiles.mockResolvedValueOnce({
      profiles: [{ userId: 'user-recipient-1', displayName: 'Alice' }],
      missingUserIds: [],
    });

    const firstResponse = await request(app.getHttpServer())
      .get('/contact-requests/outgoing')
      .query({ limit: '1' })
      .set('Authorization', 'Bearer access-token')
      .expect(200);
    const firstPage = firstResponse.body as OutgoingContactRequestsBody;

    expect(firstPage.items).toEqual([
      {
        id: 'relationship-1',
        recipientId: 'user-recipient-1',
        displayName: 'Alice',
        status: 'pending',
      },
    ]);
    expect(typeof firstPage.nextCursor).toBe('string');
    expect(findMany).toHaveBeenNthCalledWith(1, {
      where: { requesterId: 'user-requester', status: 'pending' },
      orderBy: { id: 'asc' },
      take: 2,
    });
    expect(getProfiles).toHaveBeenCalledWith(['user-recipient-1']);

    findMany.mockResolvedValueOnce([
      {
        id: 'relationship-2',
        requesterId: 'user-requester',
        recipientId: 'user-recipient-2',
        status: 'pending',
      },
    ]);
    getProfiles.mockResolvedValueOnce({
      profiles: [{ userId: 'user-recipient-2', displayName: 'Bob' }],
      missingUserIds: [],
    });

    const secondResponse = await request(app.getHttpServer())
      .get('/contact-requests/outgoing')
      .query({ limit: '1', cursor: firstPage.nextCursor })
      .set('Authorization', 'Bearer access-token')
      .expect(200);
    const secondPage = secondResponse.body as OutgoingContactRequestsBody;

    expect(secondPage).toEqual({
      items: [
        {
          id: 'relationship-2',
          recipientId: 'user-recipient-2',
          displayName: 'Bob',
          status: 'pending',
        },
      ],
      nextCursor: null,
    });
    expect(findMany).toHaveBeenNthCalledWith(2, {
      where: {
        requesterId: 'user-requester',
        status: 'pending',
        id: { gt: 'relationship-1' },
      },
      orderBy: { id: 'asc' },
      take: 2,
    });
  });

  it.each([
    { scenario: 'zero', query: 'limit=0', detail: limitValidationDetail },
    { scenario: 'empty', query: 'limit=', detail: limitValidationDetail },
    {
      scenario: 'repeated',
      query: 'limit=1&limit=2',
      detail: limitValidationDetail,
    },
    {
      scenario: 'a malformed cursor',
      query: 'cursor=not-a-cursor',
      detail: cursorValidationDetail,
    },
    {
      scenario: 'both invalid, reporting limit only',
      query: 'limit=0&cursor=not-a-cursor',
      detail: limitValidationDetail,
    },
  ])(
    'returns the fixed validation envelope for $scenario',
    async ({ query, detail }) => {
      const response = await request(app.getHttpServer())
        .get(`/contact-requests/outgoing?${query}`)
        .set('Authorization', 'Bearer access-token')
        .expect(400);
      const body = response.body as OutgoingContactRequestsErrorBody;

      expect(body).toEqual({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed.',
          details: [detail],
        },
      });
      expect(JSON.stringify(body)).not.toContain('not-a-cursor');
      expect(findMany).not.toHaveBeenCalled();
      expect(getProfiles).not.toHaveBeenCalled();
    },
  );

  it('returns the fixed validation envelope for a repeated cursor even when each value is a valid cursor', async () => {
    findMany.mockResolvedValueOnce([
      {
        id: 'relationship-1',
        requesterId: 'user-requester',
        recipientId: 'user-recipient-1',
        status: 'pending',
      },
      {
        id: 'relationship-2',
        requesterId: 'user-requester',
        recipientId: 'user-recipient-2',
        status: 'pending',
      },
    ]);
    const firstResponse = await request(app.getHttpServer())
      .get('/contact-requests/outgoing')
      .query({ limit: '1' })
      .set('Authorization', 'Bearer access-token')
      .expect(200);
    const { nextCursor } = firstResponse.body as OutgoingContactRequestsBody;

    expect(typeof nextCursor).toBe('string');
    findMany.mockClear();
    getProfiles.mockClear();

    const response = await request(app.getHttpServer())
      .get(
        `/contact-requests/outgoing?cursor=${nextCursor as string}&cursor=${nextCursor as string}`,
      )
      .set('Authorization', 'Bearer access-token')
      .expect(400);
    const body = response.body as OutgoingContactRequestsErrorBody;

    expect(body).toEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
        details: [cursorValidationDetail],
      },
    });
    expect(findMany).not.toHaveBeenCalled();
    expect(getProfiles).not.toHaveBeenCalled();
  });

  it('returns authentication required before query validation for a missing header', async () => {
    const response = await request(app.getHttpServer())
      .get('/contact-requests/outgoing?limit=0')
      .expect(401);
    const body = response.body as OutgoingContactRequestsErrorBody;

    expect(body).toEqual({
      error: {
        code: 'AUTHENTICATION_REQUIRED',
        message: 'Authentication is required.',
      },
    });
    expect(response.headers['www-authenticate']).toBe('Bearer realm="huddle"');
    expect(verifyAccessToken).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
    expect(getProfiles).not.toHaveBeenCalled();
  });

  it('returns authentication required before query validation for an invalid access token', async () => {
    verifyAccessToken.mockRejectedValueOnce(new InvalidAccessTokenError());

    const response = await request(app.getHttpServer())
      .get('/contact-requests/outgoing?limit=0')
      .set('Authorization', 'Bearer unusable-access-token')
      .expect(401);
    const body = response.body as OutgoingContactRequestsErrorBody;

    expect(body).toEqual({
      error: {
        code: 'AUTHENTICATION_REQUIRED',
        message: 'Authentication is required.',
      },
    });
    expect(response.headers['www-authenticate']).toBe('Bearer realm="huddle"');
    expect(verifyAccessToken).toHaveBeenCalledWith('unusable-access-token');
    expect(findMany).not.toHaveBeenCalled();
    expect(getProfiles).not.toHaveBeenCalled();
  });

  it.each([
    {
      scenario: 'a repository lookup rejection',
      arrangeFailure: (internalMessage: string) => {
        findMany.mockRejectedValueOnce(new Error(internalMessage));
      },
      internalMessage: 'private outgoing repository failure',
      expectedGetProfilesCalls: 0,
    },
    {
      scenario: 'a Profile Query rejection',
      arrangeFailure: (internalMessage: string) => {
        findMany.mockResolvedValueOnce([
          {
            id: 'relationship-1',
            requesterId: 'user-requester',
            recipientId: 'user-recipient-1',
            status: 'pending',
          },
        ]);
        getProfiles.mockRejectedValueOnce(new Error(internalMessage));
      },
      internalMessage: 'private profile query failure',
      expectedGetProfilesCalls: 1,
    },
  ])(
    'returns the fixed OUTGOING_CONTACT_REQUEST_LISTING_UNAVAILABLE response for $scenario',
    async ({ arrangeFailure, internalMessage, expectedGetProfilesCalls }) => {
      arrangeFailure(internalMessage);

      const response = await request(app.getHttpServer())
        .get('/contact-requests/outgoing')
        .set('Authorization', 'Bearer access-token')
        .expect(503);
      const body = response.body as OutgoingContactRequestsErrorBody;

      expect(body).toEqual({
        error: {
          code: 'OUTGOING_CONTACT_REQUEST_LISTING_UNAVAILABLE',
          message: 'Outgoing Contact requests are temporarily unavailable.',
        },
      });
      expect(JSON.stringify(body)).not.toContain(internalMessage);
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(getProfiles).toHaveBeenCalledTimes(expectedGetProfilesCalls);
    },
  );

  it('returns only the fixed internal-error response for an unexpected failure', async () => {
    const internalValues = [
      'unexpected verifier failure',
      'JWT_PROVIDER_FAILURE',
      'private@example.com',
      'secret-access-token',
      'D:\\internal\\outgoing-contact-requests.ts',
    ];
    verifyAccessToken.mockRejectedValueOnce(
      Object.assign(new Error(internalValues[0]), {
        providerCode: internalValues[1],
        principalEmail: internalValues[2],
        token: internalValues[3],
        stack: internalValues[4],
      }),
    );

    const response = await request(app.getHttpServer())
      .get('/contact-requests/outgoing')
      .set('Authorization', 'Bearer secret-access-token')
      .expect(500);
    const body = response.body as OutgoingContactRequestsErrorBody;

    expect(body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
      },
    });
    const serializedBody = JSON.stringify(body);
    for (const internalValue of internalValues) {
      expect(serializedBody).not.toContain(internalValue);
    }
    expect(verifyAccessToken).toHaveBeenCalledWith('secret-access-token');
    expect(findMany).not.toHaveBeenCalled();
    expect(getProfiles).not.toHaveBeenCalled();
  });
});
