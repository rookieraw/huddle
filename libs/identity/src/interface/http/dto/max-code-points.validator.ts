import { registerDecorator, ValidationOptions } from 'class-validator';

/**
 * Checks that a string has at most `max` Unicode code points, counted as the
 * Domain counts them. Unlike `MaxLength`, it does not discount variation
 * selectors.
 */
export function MaxCodePoints(
  max: number,
  validationOptions?: ValidationOptions,
) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'maxCodePoints',
      target: object.constructor,
      propertyName,
      constraints: [max],
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          return typeof value === 'string' && Array.from(value).length <= max;
        },
        defaultMessage() {
          return `${propertyName} must have at most ${max} code points`;
        },
      },
    });
  };
}
