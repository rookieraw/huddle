import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { ApplicationErrorEnvelopeDto } from '../application-error-response.dto';
import {
  contactErrorMessages,
  contactValidationDetailMessages,
} from './contact-error-messages';
import { bearerChallenge } from './contact-request-exception.filter';

const errorStatusDescriptions: Record<number, string> = {
  400: 'The request failed validation or is not allowed.',
  401: 'Authentication is missing or unusable.',
  404: 'The target resource was not found.',
  409: 'The relationship is in a conflicting state.',
  500: 'An unclassified unexpected failure.',
  503: 'A required dependency is temporarily unavailable.',
};

function messageOf(code: string): string {
  const message = contactErrorMessages[code];

  if (message === undefined) {
    throw new Error(`No documented message for error code ${code}.`);
  }

  return message;
}

type ErrorExample = [string, { summary: string; value: unknown }];

function detailMessageOf(field: string): string {
  const message = contactValidationDetailMessages[field];

  if (message === undefined) {
    throw new Error(`No documented validation message for field ${field}.`);
  }

  return message;
}

// A validation failure always carries exactly one detail, so each field the
// operation can report gets its own example.
function examplesOf(
  code: string,
  validationFields: readonly string[],
): ErrorExample[] {
  const message = messageOf(code);

  if (code !== 'VALIDATION_FAILED') {
    return [[code, { summary: code, value: { error: { code, message } } }]];
  }

  if (validationFields.length === 0) {
    throw new Error(`${code} needs the validation fields it can report.`);
  }

  return validationFields.map((field) => [
    `${code}_${field}`,
    {
      summary: `${code} (${field})`,
      value: {
        error: {
          code,
          message,
          details: [{ field, message: detailMessageOf(field) }],
        },
      },
    },
  ]);
}

/**
 * Documents the error responses of a Contacts operation. It is documentation
 * only: the exception filter produces the actual responses.
 */
export function ApiContactErrorResponses(
  errors: Record<number, readonly string[]>,
  validationFields: readonly string[] = [],
) {
  return applyDecorators(
    ...Object.entries(errors).map(([status, codes]) =>
      ApiResponse({
        status: Number(status),
        description: errorStatusDescriptions[Number(status)],
        ...(status === String(HttpStatus.UNAUTHORIZED) && {
          headers: {
            'WWW-Authenticate': {
              description: 'The authentication challenge.',
              schema: { type: 'string', enum: [bearerChallenge] },
            },
          },
        }),
        examples: Object.fromEntries(
          codes.flatMap((code) => examplesOf(code, validationFields)),
        ),
        schema: {
          allOf: [
            { $ref: getSchemaPath(ApplicationErrorEnvelopeDto) },
            {
              type: 'object',
              properties: {
                error: {
                  type: 'object',
                  properties: {
                    code: { type: 'string', enum: [...codes] },
                  },
                },
              },
            },
          ],
        },
      }),
    ),
  );
}
