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
  Catch,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { ApiValidationException } from '../api-validation.pipe';
import { ContactRequestAuthenticationRequiredError } from './contact-request-authentication.guard';

type ContactRequestHttpResponse = {
  status(statusCode: number): ContactRequestHttpResponse;
  json(body: unknown): void;
  setHeader(name: string, value: string): void;
};

/**
 * The challenge every Chat 401 carries in WWW-Authenticate, as `http.md` →
 * Error Response Headers defines it. This filter sends it, and the
 * documentation lists it.
 */
export const bearerChallenge = 'Bearer realm="huddle"';

type ContactRequestPublicError = {
  code: string;
  message: string;
  details?: Array<{
    field: string;
    message: string;
  }>;
};

function writeErrorResponse(
  response: ContactRequestHttpResponse,
  statusCode: HttpStatus,
  error: ContactRequestPublicError,
): void {
  response.status(statusCode).json({ error });
}

@Catch()
export class ContactRequestExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host
      .switchToHttp()
      .getResponse<ContactRequestHttpResponse>();

    if (exception instanceof ContactRequestAuthenticationRequiredError) {
      response.setHeader('WWW-Authenticate', bearerChallenge);
      writeErrorResponse(response, HttpStatus.UNAUTHORIZED, {
        code: 'AUTHENTICATION_REQUIRED',
        message: 'Authentication is required.',
      });

      return;
    }

    if (exception instanceof SelfContactRequestError) {
      writeErrorResponse(response, HttpStatus.BAD_REQUEST, {
        code: 'SELF_CONTACT_REQUEST',
        message: 'A Contact request cannot target the requester.',
      });

      return;
    }

    if (exception instanceof ContactTargetNotFoundError) {
      writeErrorResponse(response, HttpStatus.NOT_FOUND, {
        code: 'CONTACT_TARGET_NOT_FOUND',
        message: 'Contact target was not found.',
      });

      return;
    }

    if (exception instanceof ContactTargetLookupUnavailableError) {
      writeErrorResponse(response, HttpStatus.SERVICE_UNAVAILABLE, {
        code: 'CONTACT_TARGET_LOOKUP_UNAVAILABLE',
        message: 'Contact target validation is temporarily unavailable.',
      });

      return;
    }

    if (
      exception instanceof ContactRelationshipNotFoundError ||
      exception instanceof ContactRequestAcceptanceNotAuthorizedError ||
      exception instanceof ContactRequestRejectionNotAuthorizedError
    ) {
      writeErrorResponse(response, HttpStatus.NOT_FOUND, {
        code: 'CONTACT_REQUEST_NOT_FOUND',
        message: 'Contact request was not found.',
      });

      return;
    }

    if (exception instanceof ContactNotFoundError) {
      writeErrorResponse(response, HttpStatus.NOT_FOUND, {
        code: 'CONTACT_NOT_FOUND',
        message: 'Contact was not found.',
      });

      return;
    }

    if (exception instanceof ContactRemovalUnavailableError) {
      writeErrorResponse(response, HttpStatus.SERVICE_UNAVAILABLE, {
        code: 'CONTACT_REMOVAL_UNAVAILABLE',
        message: 'Contact removal is temporarily unavailable.',
      });

      return;
    }

    if (exception instanceof ContactRequestAlreadyAcceptedError) {
      writeErrorResponse(response, HttpStatus.CONFLICT, {
        code: 'CONTACT_REQUEST_ALREADY_ACCEPTED',
        message: 'Contact request has already been accepted.',
      });

      return;
    }

    if (exception instanceof ContactRequestAlreadyRejectedError) {
      writeErrorResponse(response, HttpStatus.CONFLICT, {
        code: 'CONTACT_REQUEST_ALREADY_REJECTED',
        message: 'Contact request has already been rejected.',
      });

      return;
    }

    if (exception instanceof ContactRequestRejectionUnavailableError) {
      writeErrorResponse(response, HttpStatus.SERVICE_UNAVAILABLE, {
        code: 'CONTACT_REQUEST_REJECTION_UNAVAILABLE',
        message: 'Contact request rejection is temporarily unavailable.',
      });

      return;
    }

    if (exception instanceof ContactRequestAcceptanceUnavailableError) {
      writeErrorResponse(response, HttpStatus.SERVICE_UNAVAILABLE, {
        code: 'CONTACT_REQUEST_ACCEPTANCE_UNAVAILABLE',
        message: 'Contact request acceptance is temporarily unavailable.',
      });

      return;
    }

    if (exception instanceof ContactRequestUnavailableError) {
      writeErrorResponse(response, HttpStatus.SERVICE_UNAVAILABLE, {
        code: 'CONTACT_REQUEST_UNAVAILABLE',
        message: 'Contact request service is temporarily unavailable.',
      });

      return;
    }

    if (exception instanceof IncomingContactRequestListingUnavailableError) {
      writeErrorResponse(response, HttpStatus.SERVICE_UNAVAILABLE, {
        code: 'CONTACT_REQUEST_LISTING_UNAVAILABLE',
        message: 'Incoming Contact requests are temporarily unavailable.',
      });

      return;
    }

    if (exception instanceof OutgoingContactRequestListingUnavailableError) {
      writeErrorResponse(response, HttpStatus.SERVICE_UNAVAILABLE, {
        code: 'OUTGOING_CONTACT_REQUEST_LISTING_UNAVAILABLE',
        message: 'Outgoing Contact requests are temporarily unavailable.',
      });

      return;
    }

    if (exception instanceof AcceptedContactListingUnavailableError) {
      writeErrorResponse(response, HttpStatus.SERVICE_UNAVAILABLE, {
        code: 'ACCEPTED_CONTACT_LISTING_UNAVAILABLE',
        message: 'Accepted Contacts are temporarily unavailable.',
      });

      return;
    }

    if (exception instanceof InvalidContactListLimitError) {
      writeErrorResponse(response, HttpStatus.BAD_REQUEST, {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
        details: [
          {
            field: 'limit',
            message: 'limit must be an integer from 1 to 50.',
          },
        ],
      });

      return;
    }

    if (exception instanceof InvalidContactListCursorError) {
      writeErrorResponse(response, HttpStatus.BAD_REQUEST, {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
        details: [
          {
            field: 'cursor',
            message: 'cursor must be a valid cursor.',
          },
        ],
      });

      return;
    }

    if (exception instanceof ApiValidationException) {
      writeErrorResponse(response, HttpStatus.BAD_REQUEST, {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
        details: [
          {
            field: 'targetUserId',
            message: 'targetUserId must be a non-empty string.',
          },
        ],
      });

      return;
    }

    writeErrorResponse(response, HttpStatus.INTERNAL_SERVER_ERROR, {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    });
  }
}
