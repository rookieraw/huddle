import { type ArgumentMetadata } from '@nestjs/common';
import { IsString } from 'class-validator';
import {
  ApiValidationException,
  ApiValidationPipe,
} from './api-validation.pipe';

class ValidationFixtureDto {
  @IsString()
  value!: string;

  @IsString()
  other!: string;
}

const bodyMetadata: ArgumentMetadata = {
  type: 'body',
  metatype: ValidationFixtureDto,
};

async function captureFailure(input: unknown): Promise<unknown> {
  return new ApiValidationPipe().transform(input, bodyMetadata).then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe('ApiValidationPipe', () => {
  it('reports the failing top-level fields as structured data, without library text', async () => {
    const failure = await captureFailure({ value: 42, other: 43 });

    expect(failure).toBeInstanceOf(ApiValidationException);

    if (!(failure instanceof ApiValidationException)) {
      throw new Error('Expected the validation pipe to reject the input.');
    }

    expect(failure.getStatus()).toBe(400);
    expect(failure.getResponse()).toEqual({
      statusCode: 400,
      fields: ['value', 'other'],
    });
  });

  it('reports only the fields that failed', async () => {
    const failure = await captureFailure({ value: 'accepted', other: 43 });

    expect(
      failure instanceof ApiValidationException && failure.getResponse(),
    ).toEqual({ statusCode: 400, fields: ['other'] });
  });

  it('preserves whitelist and transform behavior', async () => {
    const result: unknown = await new ApiValidationPipe().transform(
      { value: 'accepted', other: 'kept', unsupported: 'removed' },
      bodyMetadata,
    );

    expect(result).toBeInstanceOf(ValidationFixtureDto);
    expect(result).toEqual({ value: 'accepted', other: 'kept' });
  });
});
