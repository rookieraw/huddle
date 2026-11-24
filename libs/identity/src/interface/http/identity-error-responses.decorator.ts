import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { TransitionalIdentityErrorDto } from './dto/transitional-identity-error.dto';
import {
  bearerChallenge,
  identityErrorOutcomes,
  type IdentityErrorCode,
} from './identity-error-outcomes';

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

// The API Gateway registers this schema with the description. Identity
// cannot import the gateway's class, so it refers to the schema by name.
const applicationErrorEnvelopeSchema =
  '#/components/schemas/ApplicationErrorEnvelopeDto';

/**
 * Documents error responses that use the stable application error envelope,
 * keyed by status, each narrowed to its codes with one example per code. It
 * is documentation only: the exception filter produces the actual bodies.
 */
export function ApiIdentityEnvelopeErrorResponses(
  errors: Record<
    number,
    { description: string; codes: readonly IdentityErrorCode[] }
  >,
) {
  return applyDecorators(
    ...Object.entries(errors).map(([status, { description, codes }]) =>
      ApiResponse({
        status: Number(status),
        description,
        ...(Number(status) === HttpStatus.UNAUTHORIZED && {
          headers: {
            'WWW-Authenticate': {
              description: 'The authentication challenge.',
              schema: { type: 'string', enum: [bearerChallenge] },
            },
          },
        }),
        examples: Object.fromEntries(
          codes.map((code) => [
            code,
            {
              summary: code,
              value: {
                error: { code, message: identityErrorOutcomes[code].message },
              },
            },
          ]),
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
      }),
    ),
  );
}
