import {
  AcceptedContactListingUnavailableError,
  ContactNotFoundError,
  ContactRelationshipNotFoundError,
  ContactRemovalUnavailableError,
  ContactRequestAcceptanceNotAuthorizedError,
  ContactRequestAcceptanceUnavailableError,
  ContactRequestAlreadyAcceptedError,
  ContactRequestAlreadyRejectedError,
  IncomingContactRequestListingUnavailableError,
  ContactRequestRejectionNotAuthorizedError,
  ContactRequestRejectionUnavailableError,
  ContactRequestUnavailableError,
  ContactTargetLookupUnavailableError,
  ContactTargetNotFoundError,
  InvalidContactListCursorError,
  InvalidContactListLimitError,
  OutgoingContactRequestListingUnavailableError,
  SelfContactRequestError,
} from '@huddle/chat';
import {
  BadRequestException,
  HttpStatus,
  type ArgumentsHost,
} from '@nestjs/common';
import { ContactRequestAuthenticationRequiredError } from './contact-request-authentication.guard';
import { ContactRequestExceptionFilter } from './contact-request-exception.filter';
import { ApiValidationException } from '../api-validation.pipe';

function createArgumentsHost() {
  const response = {
    status: jest.fn(),
    json: jest.fn(),
    setHeader: jest.fn(),
  };
  response.status.mockReturnValue(response);

  return {
    host: {
      switchToHttp: () => ({
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost,
    response,
  };
}

describe('ContactRequestExceptionFilter', () => {
  it('returns only the fixed safe validation envelope', () => {
    const filter = new ContactRequestExceptionFilter();
    const { host, response } = createArgumentsHost();
    const rejectedValue = 'private-target-value';
    const validationFailure = new ApiValidationException({
      statusCode: HttpStatus.BAD_REQUEST,
      message: [
        `targetUserId rejected ${rejectedValue}`,
        'requesterId should not exist',
      ],
      error: 'Bad Request',
      target: {
        targetUserId: rejectedValue,
      },
    });

    filter.catch(validationFailure, host);

    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
        details: [
          {
            field: 'targetUserId',
            message: 'targetUserId must be a non-empty string.',
          },
        ],
      },
    });
    expect(JSON.stringify(response.json.mock.calls)).not.toContain(
      rejectedValue,
    );
    expect(response.setHeader).not.toHaveBeenCalled();
  });

  it('returns the fixed limit validation envelope with a single limit detail', () => {
    const filter = new ContactRequestExceptionFilter();
    const { host, response } = createArgumentsHost();

    filter.catch(new InvalidContactListLimitError(), host);

    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
        details: [
          {
            field: 'limit',
            message: 'limit must be an integer from 1 to 50.',
          },
        ],
      },
    });
    expect(response.setHeader).not.toHaveBeenCalled();
  });

  it('returns the fixed cursor validation envelope with a single cursor detail', () => {
    const filter = new ContactRequestExceptionFilter();
    const { host, response } = createArgumentsHost();

    filter.catch(new InvalidContactListCursorError(), host);

    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
        details: [
          {
            field: 'cursor',
            message: 'cursor must be a valid cursor.',
          },
        ],
      },
    });
    expect(response.setHeader).not.toHaveBeenCalled();
  });

  it('returns the fixed authentication-required envelope with the Bearer challenge', () => {
    const filter = new ContactRequestExceptionFilter();
    const { host, response } = createArgumentsHost();

    filter.catch(new ContactRequestAuthenticationRequiredError(), host);

    expect(response.status).toHaveBeenCalledWith(HttpStatus.UNAUTHORIZED);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'AUTHENTICATION_REQUIRED',
        message: 'Authentication is required.',
      },
    });
    expect(response.setHeader).toHaveBeenCalledTimes(1);
    expect(response.setHeader).toHaveBeenCalledWith(
      'WWW-Authenticate',
      'Bearer realm="huddle"',
    );
  });

  it.each([
    {
      exception: new SelfContactRequestError(),
      status: HttpStatus.BAD_REQUEST,
      code: 'SELF_CONTACT_REQUEST',
      message: 'A Contact request cannot target the requester.',
    },
    {
      exception: new ContactTargetNotFoundError(),
      status: HttpStatus.NOT_FOUND,
      code: 'CONTACT_TARGET_NOT_FOUND',
      message: 'Contact target was not found.',
    },
    {
      exception: new ContactTargetLookupUnavailableError(),
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'CONTACT_TARGET_LOOKUP_UNAVAILABLE',
      message: 'Contact target validation is temporarily unavailable.',
    },
    {
      exception: new ContactRequestUnavailableError(),
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'CONTACT_REQUEST_UNAVAILABLE',
      message: 'Contact request service is temporarily unavailable.',
    },
    {
      exception: new ContactRelationshipNotFoundError(),
      status: HttpStatus.NOT_FOUND,
      code: 'CONTACT_REQUEST_NOT_FOUND',
      message: 'Contact request was not found.',
    },
    {
      exception: new ContactRequestAcceptanceNotAuthorizedError(),
      status: HttpStatus.NOT_FOUND,
      code: 'CONTACT_REQUEST_NOT_FOUND',
      message: 'Contact request was not found.',
    },
    {
      exception: new ContactRequestAlreadyAcceptedError(),
      status: HttpStatus.CONFLICT,
      code: 'CONTACT_REQUEST_ALREADY_ACCEPTED',
      message: 'Contact request has already been accepted.',
    },
    {
      exception: new ContactRequestAcceptanceUnavailableError(),
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'CONTACT_REQUEST_ACCEPTANCE_UNAVAILABLE',
      message: 'Contact request acceptance is temporarily unavailable.',
    },
    {
      exception: new ContactRequestRejectionNotAuthorizedError(),
      status: HttpStatus.NOT_FOUND,
      code: 'CONTACT_REQUEST_NOT_FOUND',
      message: 'Contact request was not found.',
    },
    {
      exception: new ContactRequestAlreadyRejectedError(),
      status: HttpStatus.CONFLICT,
      code: 'CONTACT_REQUEST_ALREADY_REJECTED',
      message: 'Contact request has already been rejected.',
    },
    {
      exception: new ContactRequestRejectionUnavailableError(),
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'CONTACT_REQUEST_REJECTION_UNAVAILABLE',
      message: 'Contact request rejection is temporarily unavailable.',
    },
    {
      exception: new ContactNotFoundError(),
      status: HttpStatus.NOT_FOUND,
      code: 'CONTACT_NOT_FOUND',
      message: 'Contact was not found.',
    },
    {
      exception: new ContactRemovalUnavailableError(),
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'CONTACT_REMOVAL_UNAVAILABLE',
      message: 'Contact removal is temporarily unavailable.',
    },
    {
      exception: new IncomingContactRequestListingUnavailableError(),
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'CONTACT_REQUEST_LISTING_UNAVAILABLE',
      message: 'Incoming Contact requests are temporarily unavailable.',
    },
    {
      exception: new OutgoingContactRequestListingUnavailableError(),
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'OUTGOING_CONTACT_REQUEST_LISTING_UNAVAILABLE',
      message: 'Outgoing Contact requests are temporarily unavailable.',
    },
    {
      exception: new AcceptedContactListingUnavailableError(),
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'ACCEPTED_CONTACT_LISTING_UNAVAILABLE',
      message: 'Accepted Contacts are temporarily unavailable.',
    },
  ])(
    'returns the fixed $code envelope',
    ({ exception, status, code, message }) => {
      const filter = new ContactRequestExceptionFilter();
      const { host, response } = createArgumentsHost();

      filter.catch(exception, host);

      expect(response.status).toHaveBeenCalledWith(status);
      expect(response.json).toHaveBeenCalledWith({
        error: {
          code,
          message,
        },
      });
      expect(response.setHeader).not.toHaveBeenCalled();
    },
  );

  it('returns only the fixed internal-error envelope for an unexpected failure', () => {
    const filter = new ContactRequestExceptionFilter();
    const { host, response } = createArgumentsHost();
    const internalValues = [
      'Prisma request failed',
      'P2002',
      'chat_contact_relationship_current_pair_key',
      'private@example.com',
      'secret-access-token',
      'D:\\internal\\contact-request.ts',
    ];
    const unexpectedFailure = Object.assign(
      new BadRequestException(internalValues[0]),
      {
        code: internalValues[1],
        constraint: internalValues[2],
        principalEmail: internalValues[3],
        token: internalValues[4],
        stack: internalValues[5],
      },
    );

    filter.catch(unexpectedFailure, host);

    expect(response.status).toHaveBeenCalledWith(
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
      },
    });

    const serializedResponse = JSON.stringify(response.json.mock.calls);
    for (const internalValue of internalValues) {
      expect(serializedResponse).not.toContain(internalValue);
    }
    expect(response.setHeader).not.toHaveBeenCalled();
  });
});
