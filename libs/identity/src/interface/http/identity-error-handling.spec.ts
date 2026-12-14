import { EXCEPTION_FILTERS_METADATA } from '@nestjs/common/constants';
import { IdentityController } from './identity.controller';
import { IdentityExceptionFilter } from './identity-exception.filter';
import { UsersController } from './users.controller';

// The OpenAPI operation id is the handler name, so the operation each
// handler's exception filter carries must be that same name.
const handlers = [IdentityController, UsersController].flatMap((controller) =>
  Object.getOwnPropertyNames(controller.prototype)
    .filter((name) => name !== 'constructor')
    .map((name): [string, unknown] => [
      name,
      Reflect.get(controller.prototype, name),
    ]),
);

describe('Identity error handling', () => {
  it.each(handlers)(
    'gives the Identity exception filter of %s its own handler name as the operation',
    (name, handler) => {
      const filters = (Reflect.getMetadata(
        EXCEPTION_FILTERS_METADATA,
        handler as object,
      ) ?? []) as unknown[];

      for (const filter of filters) {
        if (filter instanceof IdentityExceptionFilter) {
          expect(filter.operation).toBe(name);
        }
      }
    },
  );
});
