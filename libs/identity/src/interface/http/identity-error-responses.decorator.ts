import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { TransitionalIdentityErrorDto } from './dto/transitional-identity-error.dto';
import {
  bearerChallenge,
  identityErrorOutcomes,
  validationTableOf,
  type IdentityErrorCode,
} from './identity-error-outcomes';
import type { IdentityOperation } from './identity-operation';

export const VALIDATION_FAILURE = 'The request body failed validation.';
export const UNEXPECTED_FAILURE = 'An unexpected infrastructure failure.';

/**
 * Documents the error responses of an Identity operation, keyed by status.
 * It is documentation only: the framework produces the actual bodies, and each
 * response is narrowed to its own status.
 */
export function ApiIdentityErrorResponses(errors: Record<number, string>) {
  return applyDecorators(
    ApiExtraModels(TransitionalIdentityErrorDto),
    ...Object.entries(errors).map(([status, description]) =>
      ApiResponse({
        status: Number(status),
        description,
        schema: {
          allOf: [
            { $ref: getSchemaPath(TransitionalIdentityErrorDto) },
            {
              type: 'object',
              properties: {
                statusCode: { type: 'integer', enum: [Number(status)] },
              },
            },
          ],
        },
      }),
    ),
  );
}

/**
 * Documents error responses that use the stable application error envelope,
 * keyed by status, each narrowed to its codes with one example per code, and
 * for VALIDATION_FAILED one example per field of the operation's validation
 * table. The operation is the decorated handler's name. It is documentation
 * only: the exception filter produces the actual bodies.
 */
export function ApiIdentityEnvelopeErrorResponses(
  errors: Record<
    number,
    { description: string; codes: readonly IdentityErrorCode[] }
  >,
): MethodDecorator {
  return (target, propertyKey, descriptor) => {
    const operation = String(propertyKey) as IdentityOperation;

    applyDecorators(
      ...Object.entries(errors).map(([status, { description, codes }]) =>
        envelopeResponse(operation, Number(status), description, codes),
      ),
    )(target, propertyKey, descriptor);
  };
}

// The API Gateway registers this schema with the description. Identity
// cannot import the gateway's class, so it refers to the schema by name.
const applicationErrorEnvelopeSchema =
  '#/components/schemas/ApplicationErrorEnvelopeDto';

function envelopeResponse(
  operation: IdentityOperation,
  status: number,
  description: string,
  codes: readonly IdentityErrorCode[],
) {
  return ApiResponse({
    status,
    description,
    ...(status === HttpStatus.UNAUTHORIZED && {
      headers: {
        'WWW-Authenticate': {
          description: 'The authentication challenge.',
          schema: { type: 'string', enum: [bearerChallenge] },
        },
      },
    }),
    examples: Object.fromEntries(
      codes.flatMap((code) => examplesOf(operation, code)),
    ),
    schema: {
      allOf: [
        { $ref: applicationErrorEnvelopeSchema },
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
  });
}

type ErrorExample = [string, { summary: string; value: unknown }];

// A validation failure in an example carries exactly one detail, so each
// field the operation validates gets its own example.
function examplesOf(
  operation: IdentityOperation,
  code: IdentityErrorCode,
): ErrorExample[] {
  const { message } = identityErrorOutcomes[code];

  if (code !== 'VALIDATION_FAILED') {
    return [[code, { summary: code, value: { error: { code, message } } }]];
  }

  const table = validationTableOf(operation);

  if (table === undefined) {
    throw new Error(
      `${operation} documents ${code} without a validation table.`,
    );
  }

  return Object.entries(table).map(([field, detail]) => [
    `${code}_${field}`,
    {
      summary: `${code} (${field})`,
      value: {
        error: { code, message, details: [{ field, message: detail }] },
      },
    },
  ]);
}
