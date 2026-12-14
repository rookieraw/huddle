import { NestExpressApplication } from '@nestjs/platform-express';
import request, { Response } from 'supertest';
import { validateAgainstSchema } from './openapi-schema-conformance';

// Shared checks for the Identity response-agreement spec files. Each file
// arranges the responses that its manifest entry declares (see
// identity-response-agreement-manifest.ts).

export type OpenApiDocument = {
  paths: Record<
    string,
    Record<
      string,
      {
        tags?: string[];
        responses?: Record<
          string,
          { content?: Record<string, { schema?: unknown }> }
        >;
      }
    >
  >;
};

export type Scenario = {
  name: string;
  method: 'get' | 'post';
  template: string;
  status: number;
  perform: () => Promise<Response>;
};

const identityTags = ['Authentication', 'OAuth', 'Current user'];

/** The response key a scenario arranges: `method path status`. */
export function responseKey(scenario: Scenario): string {
  return `${scenario.method} ${scenario.template} ${scenario.status}`;
}

/** The distinct keys, sorted, for comparisons with readable differences. */
export function distinctSorted(keys: Iterable<string>): string[] {
  return [...new Set(keys)].sort();
}

/** Fetches the description the application serves. */
export async function fetchDocument(
  app: NestExpressApplication,
): Promise<OpenApiDocument> {
  const response = await request(app.getHttpServer())
    .get('/docs/api/openapi.json')
    .expect(200);

  return response.body as OpenApiDocument;
}

/** Every response the description documents for an Identity operation. */
export function documentedIdentityResponses(
  document: OpenApiDocument,
): string[] {
  return Object.entries(document.paths).flatMap(([template, methods]) =>
    Object.entries(methods)
      .filter(([, operation]) =>
        (operation.tags ?? []).some((tag) => identityTags.includes(tag)),
      )
      .flatMap(([method, operation]) =>
        Object.keys(operation.responses ?? {}).map(
          (status) => `${method} ${template} ${status}`,
        ),
      ),
  );
}

/**
 * Performs the scenario and checks that the response agrees with the
 * description: the documented status exists, and the body conforms to its
 * schema (or is empty when nothing is documented).
 */
export async function expectResponseAgreement(
  document: OpenApiDocument,
  scenario: Scenario,
): Promise<void> {
  const response = await scenario.perform();

  // A wrong status means the scenario arranged the wrong situation, not that
  // the description disagrees.
  expect(response.status).toBe(scenario.status);

  const described =
    document.paths[scenario.template]?.[scenario.method]?.responses?.[
      String(scenario.status)
    ];

  expect(described).toBeDefined();

  if (scenario.status === 204 || scenario.status === 302) {
    expect(described?.content).toBeUndefined();
    expect(response.text).toBe('');

    if (scenario.status === 302) {
      // Only its presence is checked: the provider URL is never printed.
      expect(typeof response.headers.location).toBe('string');
    }

    return;
  }

  const schema = described?.content?.['application/json']?.schema;

  expect(schema).toBeDefined();
  expect(validateAgainstSchema(document, schema, response.body)).toEqual([]);
}
