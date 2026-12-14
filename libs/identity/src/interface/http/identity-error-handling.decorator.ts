import { UseFilters } from '@nestjs/common';
import { IdentityExceptionFilter } from './identity-exception.filter';
import type { IdentityOperation } from './identity-operation';

/**
 * Applies the Identity exception filter to the decorated handler, for the
 * operation named by the handler itself.
 */
export function IdentityErrorHandling(): MethodDecorator {
  return (target, propertyKey, descriptor) => {
    UseFilters(
      new IdentityExceptionFilter(String(propertyKey) as IdentityOperation),
    )(target, propertyKey, descriptor);
  };
}
