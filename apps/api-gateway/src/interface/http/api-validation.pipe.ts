import {
  BadRequestException,
  HttpStatus,
  type ValidationError,
  ValidationPipe,
} from '@nestjs/common';

export class ApiValidationException extends BadRequestException {
  constructor(response: string | object) {
    super(response);
    this.name = 'ApiValidationException';
  }
}

/**
 * The API-wide validation pipe. A failure is an `ApiValidationException`
 * whose response names the declared top-level fields that failed, as
 * `{ statusCode: 400, fields }`, and carries no text from the validation
 * library: each Context's error handling writes the public message for each
 * field from its own contract. Request DTOs are flat: a failure inside a
 * nested object would be reported under its top-level field only, never as a
 * nested path.
 */
export class ApiValidationPipe extends ValidationPipe {
  constructor() {
    super({ whitelist: true, transform: true });
  }

  override createExceptionFactory(): (
    validationErrors?: ValidationError[],
  ) => unknown {
    return (validationErrors = []) =>
      new ApiValidationException({
        statusCode: HttpStatus.BAD_REQUEST,
        fields: validationErrors.map(({ property }) => property),
      });
  }
}
