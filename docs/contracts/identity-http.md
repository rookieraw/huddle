# Identity HTTP Contract

Status: Implemented with documented transitional behavior  
Last verified against source: 2026-12-14

## Purpose

This document is the authoritative HTTP contract for implemented Identity endpoints.

It defines:

- Exact Identity HTTP paths and methods
- Request and response payloads
- Authentication requirements
- Identity-specific status behavior
- Transitional implemented behavior

Common HTTP conventions, shared error categories, validation behavior, and the planned capability registry are maintained in [`http.md`](http.md).

A capability appearing in the Identity Context or a delivery Phase does not create an HTTP endpoint automatically.

## Source-of-Truth Boundary

| Concern                                      | Authoritative source                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------ |
| Exact implemented Identity HTTP contracts    | This document                                                            |
| Shared HTTP conventions and error categories | [`http.md`](http.md)                                                     |
| Identity invariants and application behavior | [`../contexts/identity.md`](../contexts/identity.md)                     |
| Identity delivery state                      | [`../delivery/phases/01-identity.md`](../delivery/phases/01-identity.md) |
| Current project status                       | [`../delivery/status.md`](../delivery/status.md)                         |
| System-wide security principles              | [`../architecture/security.md`](../architecture/security.md)             |
| Executable behavior                          | Controllers, DTOs, guards, and tests                                     |

When this document and executable behavior disagree, treat the discrepancy as a defect. Verify the intended behavior and update both in the same change.

## Implementation Location

The endpoints in this document are currently implemented under:

```text
libs/identity/src/interface/http/
```

Their behavior has been checked against the controllers, DTOs, controller tests, and available E2E tests.

## Error Responses

State: Implemented. Every Identity error, on every route below, uses the
envelope, codes, messages, and statuses this section and each operation's
error table define.

### Envelope and Messages

Every Identity error uses the
[stable application error envelope](http.md#stable-application-error-envelope)
unchanged: `{ "error": { "code", "message", "details"? } }`. Clients branch on
`error.code`.

Each code has exactly one status and one fixed public message. No public
message or detail comes from a Domain error, a framework exception, the
validation library, an authentication library, the database, or the body
parser, and client input is never echoed. A failure that no rule below
classifies is `500 INTERNAL_ERROR`, never a guessed client error.

| Code                          | Status | Public message                                 | Consumer action                                                                                                                                                                                                                                 |
| ----------------------------- | -----: | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION_FAILED`           |    400 | Request validation failed.                     | Correct the fields named in `details`, then retry. Without `details`, correct the request format.                                                                                                                                               |
| `EMAIL_ALREADY_REGISTERED`    |    409 | Email is already registered.                   | Do not retry unchanged. Offer sign-in, or registration with another email.                                                                                                                                                                      |
| `VERIFICATION_TOKEN_INVALID`  |    400 | Verification token is invalid or expired.      | Do not retry the same token. If the token was used before, or an earlier attempt ended in `INTERNAL_ERROR` or `DEPENDENCY_UNAVAILABLE`, the email may already be verified, so offer sign-in. Otherwise the user needs a new verification token. |
| `INVALID_CREDENTIALS`         |    401 | Email or password is invalid.                  | Let the user correct the email or password. Never say which one is wrong.                                                                                                                                                                       |
| `EMAIL_NOT_VERIFIED`          |    403 | Email address is not verified.                 | Tell the user to verify their email before signing in.                                                                                                                                                                                          |
| `REFRESH_TOKEN_INVALID`       |    401 | Refresh token is invalid or expired.           | Discard the stored token pair and sign in again.                                                                                                                                                                                                |
| `AUTHENTICATION_REQUIRED`     |    401 | Authentication is required.                    | Get a new access token (refresh it, or sign in again), then retry.                                                                                                                                                                              |
| `FORBIDDEN`                   |    403 | Access is not allowed.                         | Do not retry unchanged. The session stays valid, so keep the stored token pair.                                                                                                                                                                 |
| `OAUTH_AUTHENTICATION_FAILED` |    401 | Provider authentication failed.                | Offer to start provider sign-in again.                                                                                                                                                                                                          |
| `DEPENDENCY_UNAVAILABLE`      |    503 | A required service is temporarily unavailable. | Retry later. Do not assume whether the operation completed. Reconcile before retrying, as the operation's notes describe.                                                                                                                       |
| `INTERNAL_ERROR`              |    500 | An unexpected error occurred.                  | Do not assume whether the operation completed. Reconcile before retrying, as the operation's notes describe.                                                                                                                                    |

`VALIDATION_FAILED`, `AUTHENTICATION_REQUIRED`, `FORBIDDEN`,
`DEPENDENCY_UNAVAILABLE`, and `INTERNAL_ERROR` are shared codes owned by
[`http.md`](http.md#shared-error-codes-and-status-mappings); the consumer
actions above are their meaning on Identity routes. The other codes are
Identity's.

`DEPENDENCY_UNAVAILABLE` means that Identity's database is unavailable: it
refuses the connection, does not answer a connection attempt, has no
connection left for Identity, resets the connection, or ends it by shutting
down, terminating it, or reporting a connection failure. It is recognized by
the type or code the database driver reports, never by a message. Every other
database failure, such as a missing table, a missing database, or rejected
database credentials, is `INTERNAL_ERROR`, and so is an outage that the
driver reports without one of those types or codes (owner decision
2026-11-19). [Known Limits](#known-limits) names those outages and how long a
request can wait first. An unavailable database is reported as `503`
in every Context (owner decision 2026-11-18).
Identity uses the shared code rather than a narrower one, because a consumer
always knows which operation failed (owner decision 2026-11-19). Only
operations that use the database return it: the OAuth start routes and Get
Current User do not.

How a user obtains a new verification token is decided with the browser
authentication flow.

### Validation Details

`VALIDATION_FAILED` carries one detail per failing declared field, in the
order of the operation's validation table. Each field appears at most once,
with one fixed message, whichever rule failed. The rejected value is never
repeated, and undeclared fields, which are removed, are never reported.

| Field          | Operation                  | Detail message                                           |
| -------------- | -------------------------- | -------------------------------------------------------- |
| `email`        | Register, Credential Login | email must be a valid email address.                     |
| `password`     | Register                   | password must be a string of at least 8 characters.      |
| `password`     | Credential Login           | password must be a string.                               |
| `displayName`  | Register                   | displayName must have 1 to 50 characters after trimming. |
| `refreshToken` | Refresh, Logout            | refreshToken must be a string.                           |
| `token`        | Verify Email               | token must be a single non-empty value.                  |

### Account Non-Disclosure

- Validation details describe only the format of the request. They are
  produced before any account lookup and never state whether an account
  exists, whether its email is verified, or whether a password matches.
  Credential Login's `password` rule is "must be a string", with no length
  rule.
- A `401` or `403` never carries `details`.
- An unknown email, a wrong password, and an account without a password are
  indistinguishable: the same status, code, message, and body.
- `EMAIL_NOT_VERIFIED` is distinct, and is reachable only after the correct
  password.
- Registration's `409 EMAIL_ALREADY_REGISTERED` is a stated, accepted
  disclosure.
- Every OAuth callback failure shares `OAUTH_AUTHENTICATION_FAILED`,
  including a refused account link. The shared code does not hide account
  existence: a person who controls a provider account showing a given email
  can tell from success or failure whether a Huddle account with that email
  exists. That is a limit of the current account-linking rules.

### Precedence

On every Identity route:

1. A request rejected before routing gets the outcome in
   [Requests Rejected Before Routing](http.md#requests-rejected-before-routing).
   This includes a body that cannot be parsed, even on a route that needs an
   access token. Those outcomes are not repeated per operation below, and a
   statement below about an operation's outcomes covers only its
   operation-specific outcomes.
2. An access-token failure gets `AUTHENTICATION_REQUIRED`.
3. A format failure gets `VALIDATION_FAILED`.
4. The operation's own outcomes follow.

Every `401` carries `WWW-Authenticate`, as
[Error Response Headers](http.md#error-response-headers) defines.

### Error Logging

Identity applies the shared
[error logging rule](http.md#information-minimization) on every Identity
route. Each logged outcome produces one entry that holds only the code, the
operation, and the class names of the error and of the errors along its cause
chain, for example `INTERNAL_ERROR in googleCallback: Error <- TypeError`. An
entry never holds request values, tokens, or message text. The cause chain is
included because OAuth sign-in wraps an unexpected failure in a generic
error, so the outer class alone cannot tell a database failure from a
programming error (owner decision 2026-12-12).

| Outcome                                                                                                                                                      | Level                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| `AUTHENTICATION_REQUIRED`, `INVALID_CREDENTIALS`, `EMAIL_NOT_VERIFIED`, `REFRESH_TOKEN_INVALID`, `FORBIDDEN`, and `OAUTH_AUTHENTICATION_FAILED` as a refusal | Info (owner decision 2026-11-18) |
| `OAUTH_AUTHENTICATION_FAILED` as a provider-side failure: a failed call to the provider, or a callback provider `error` other than `access_denied`           | Warn (owner decision 2026-12-09) |
| `DEPENDENCY_UNAVAILABLE`, `INTERNAL_ERROR`                                                                                                                   | Error                            |
| `VALIDATION_FAILED`, `EMAIL_ALREADY_REGISTERED`, `VERIFICATION_TOKEN_INVALID`                                                                                | Not logged                       |

A provider-side failure shares its code with a refusal, so a consumer cannot
tell them apart, but the log does: such a failure may come from Huddle's own
provider configuration.

### Known Limits

- **A connection closed without an error** (owner decision 2026-11-19): when
  the database side closes a connection cleanly without an error code, the
  driver reports no type or code, so the request gets `500 INTERNAL_ERROR`
  instead of `503 DEPENDENCY_UNAVAILABLE`. This includes a database stopped
  behind a proxy that accepts and then closes connections. A connection that
  is reset gets `503`.
- **Waiting on the database** (owner decision 2026-12-14): Identity's
  database connection pool sets no connection or pool timeouts. A connection
  attempt that gets no answer is reported as `503 DEPENDENCY_UNAVAILABLE`
  only when the operating system abandons it (21 seconds in the Windows
  verification run). While all 10 pooled connections are busy, a request
  waits for one without a limit.
- **Races under non-English database messages** (owner decision
  2026-11-20): a concurrent registration, or a concurrent first OAuth
  sign-in, that loses the race for the same new email is recognized only when
  the database names the violated field, which Identity's database driver
  reads from English server messages only. With another server message
  language, the losing request gets `500` instead of
  `409 EMAIL_ALREADY_REGISTERED` or `401 OAUTH_AUTHENTICATION_FAILED`.

## Register with Email and Password

State: Transitional implementation  
Authentication: Public

```http
POST /auth/register
Content-Type: application/json
```

Request:

```json
{
  "email": "ada@example.com",
  "password": "correct-horse-battery",
  "displayName": "Ada Lovelace"
}
```

Validation:

| Field         | Requirement                                         |
| ------------- | --------------------------------------------------- |
| `email`       | Valid email                                         |
| `password`    | String with a minimum length of 8                   |
| `displayName` | String, trimmed non-blank, 1–50 Unicode code points |

Request validation counts `displayName` in Unicode code points, exactly as
this table states, including a character followed by a variation selector.

Current success:

```http
201 Created
```

Current response:

```json
{
  "id": "user-id",
  "email": "ada@example.com",
  "displayName": "Ada Lovelace",
  "verificationToken": "verification-token"
}
```

Errors (codes and messages in [Error Responses](#error-responses)):

| Situation                                                                                               | Status | Code                       | Consumer action                                                                               |
| ------------------------------------------------------------------------------------------------------- | -----: | -------------------------- | --------------------------------------------------------------------------------------------- |
| A declared field is missing or has the wrong format                                                     |    400 | `VALIDATION_FAILED`        | Correct the fields named in `details`, then retry.                                            |
| Email already registered, including a concurrent registration of the same new email that loses the race |    409 | `EMAIL_ALREADY_REGISTERED` | Offer sign-in, or registration with another email.                                            |
| The database is unavailable                                                                             |    503 | `DEPENDENCY_UNAVAILABLE`   | Retry later. The account may already exist, so a retry can return `EMAIL_ALREADY_REGISTERED`. |
| Unexpected failure                                                                                      |    500 | `INTERNAL_ERROR`           | The account may already exist, so a retry can return `EMAIL_ALREADY_REGISTERED`.              |

A lost concurrent registration is `409` only within the
[Known Limits](#known-limits).

### Transitional Security Note

Returning `verificationToken` is an explicit temporary Phase 1 behavior that stands in for authentication-critical Email delivery.

It must be removed from the public response when real verification Email delivery exists.

The final intended response must not expose the verification token.

## Verify Email

State: Implemented  
Authentication: Public

```http
GET /auth/verify?token=<verification-token>
```

Success:

```http
200 OK
```

Response:

```json
{
  "id": "user-id",
  "email": "ada@example.com",
  "verified": true
}
```

Validation:

| Field   | Requirement               |
| ------- | ------------------------- |
| `token` | One non-empty query value |

Errors (codes and messages in [Error Responses](#error-responses)):

| Situation                               | Status | Code                         | Consumer action                                                                                                                              |
| --------------------------------------- | -----: | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `token` absent, empty, or repeated      |    400 | `VALIDATION_FAILED`          | Use the verification link as received.                                                                                                       |
| Token unknown, expired, or already used |    400 | `VERIFICATION_TOKEN_INVALID` | Do not retry the same token; offer sign-in, or a new verification token.                                                                     |
| The database is unavailable             |    503 | `DEPENDENCY_UNAVAILABLE`     | Retry the same link later. The first attempt may have verified the email, so a retry can return `VERIFICATION_TOKEN_INVALID`; offer sign-in. |
| Unexpected failure                      |    500 | `INTERNAL_ERROR`             | The first attempt may have verified the email, so a retry can return `VERIFICATION_TOKEN_INVALID`; offer sign-in.                            |

The token is single-purpose and time-bounded according to Identity behavior.

The current use of a query parameter is implemented behavior. Reverse-proxy and application logs must not record verification-token values indiscriminately.

## Credential Login

State: Implemented  
Authentication: Public

```http
POST /auth/login
Content-Type: application/json
```

Request:

```json
{
  "email": "ada@example.com",
  "password": "correct-horse-battery"
}
```

Validation:

| Field      | Requirement |
| ---------- | ----------- |
| `email`    | Valid email |
| `password` | String      |

Success:

```http
200 OK
```

Response:

```json
{
  "accessToken": "jwt-access-token",
  "refreshToken": "opaque-refresh-token"
}
```

Errors (codes and messages in [Error Responses](#error-responses)):

| Situation                                                    | Status | Code                     | Consumer action                                                       |
| ------------------------------------------------------------ | -----: | ------------------------ | --------------------------------------------------------------------- |
| A declared field is missing or has the wrong format          |    400 | `VALIDATION_FAILED`      | Correct the fields named in `details`, then retry.                    |
| Unknown email, wrong password, or account without a password |    401 | `INVALID_CREDENTIALS`    | Let the user correct the email or password; never say which is wrong. |
| Correct password, email not verified                         |    403 | `EMAIL_NOT_VERIFIED`     | Tell the user to verify their email before signing in.                |
| The database is unavailable                                  |    503 | `DEPENDENCY_UNAVAILABLE` | Retry sign-in later.                                                  |
| Unexpected failure                                           |    500 | `INTERNAL_ERROR`         | Do not assume whether sign-in completed; retry sign-in.               |

The unverified-email outcome is `403`, not `401`, because the credentials
are valid and the sign-in is refused (RFC 9110 §15.5.4), which also keeps it
apart from a client's `401` handling.

Authentication errors must not reveal unnecessary account-existence details;
see [Account Non-Disclosure](#account-non-disclosure).

## Refresh Authentication Tokens

State: Implemented  
Authentication: Refresh token in request body

```http
POST /auth/refresh
Content-Type: application/json
```

Request:

```json
{
  "refreshToken": "current-refresh-token"
}
```

Success:

```http
200 OK
```

Response:

```json
{
  "accessToken": "new-jwt-access-token",
  "refreshToken": "new-refresh-token"
}
```

Validation:

| Field          | Requirement |
| -------------- | ----------- |
| `refreshToken` | String      |

Errors (codes and messages in [Error Responses](#error-responses)):

| Situation                                                                                            | Status | Code                     | Consumer action                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------- | -----: | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refreshToken` missing or not a string                                                               |    400 | `VALIDATION_FAILED`      | Correct the request before retrying.                                                                                                                                                                                 |
| Unknown, expired, revoked, or reused token (including an empty string), or its user no longer exists |    401 | `REFRESH_TOKEN_INVALID`  | Discard the stored token pair and sign in again.                                                                                                                                                                     |
| The database is unavailable                                                                          |    503 | `DEPENDENCY_UNAVAILABLE` | Retry later. If the first attempt already rotated the token, a retry with the same token counts as reuse, which revokes the user's refresh tokens and returns `REFRESH_TOKEN_INVALID`; the user then signs in again. |
| Unexpected failure                                                                                   |    500 | `INTERNAL_ERROR`         | If the first attempt already rotated the token, a retry with the same token counts as reuse, which revokes the user's refresh tokens and returns `REFRESH_TOKEN_INVALID`; the user then signs in again.              |

A missing `refreshToken` fails request validation and returns `400`, as the
implementation does.

The successful operation rotates the refresh token.

Reuse of a revoked refresh token triggers revocation of the user's known refresh tokens according to the current Identity implementation.

Clients must replace the previous token pair atomically after a successful response.

## Logout

State: Implemented  
Authentication: Bearer access token

```http
POST /auth/logout
Authorization: Bearer <access-token>
Content-Type: application/json
```

Request:

```json
{
  "refreshToken": "refresh-token-to-revoke"
}
```

Success:

```http
204 No Content
```

Current behavior:

- An unknown refresh token is treated idempotently.
- A token owned by the authenticated user is revoked.
- A token owned by another user is rejected.

Validation:

| Field          | Requirement |
| -------------- | ----------- |
| `refreshToken` | String      |

Errors (codes and messages in [Error Responses](#error-responses)):

| Situation                                                         | Status | Code                      | Consumer action                                                                 |
| ----------------------------------------------------------------- | -----: | ------------------------- | ------------------------------------------------------------------------------- |
| Access token missing or unusable (checked before body validation) |    401 | `AUTHENTICATION_REQUIRED` | Get a new access token, then retry.                                             |
| `refreshToken` missing or not a string                            |    400 | `VALIDATION_FAILED`       | Correct the request before retrying.                                            |
| Refresh token belongs to another user; it is not revoked          |    403 | `FORBIDDEN`               | Do not retry unchanged. The session stays valid, so keep the stored token pair. |
| The database is unavailable                                       |    503 | `DEPENDENCY_UNAVAILABLE`  | Do not assume whether the refresh token was revoked. Retry as described below.  |
| Unexpected failure                                                |    500 | `INTERNAL_ERROR`          | Do not assume whether the refresh token was revoked.                            |

After `503 DEPENDENCY_UNAVAILABLE`, the client retries logout with the same
refresh token only while that token has not been used to refresh since. If
the access token must be refreshed first, the client then logs out with the
refresh token that the refresh returned: a successful refresh revokes the old
token, so logging out with the old one would leave the new one active. If
that refresh returns `REFRESH_TOKEN_INVALID`, the client discards the stored
token pair. The code does not say why. The first logout may have revoked the
token, so the refresh counted as reuse, which revokes the user's refresh
tokens. The token may also have expired or been rotated by another client, or
its user may no longer exist.

A refresh token that belongs to another user is `403`, not `401`, because
the caller is authenticated and the action is refused.

Logout does not accept a body-supplied actor identifier.

## Google OAuth Start

State: Implemented; provider-environment dependent  
Authentication: Public

```http
GET /auth/oauth/google
```

Expected behavior:

```http
302 Redirect
```

The Google Passport guard redirects the browser to Google's authorization flow.

Errors (codes and messages in [Error Responses](#error-responses)):

| Situation                                                                              | Status | Code                          | Consumer action                        |
| -------------------------------------------------------------------------------------- | -----: | ----------------------------- | -------------------------------------- |
| A provider result is present: `error` in the query, or `code` in the query or the body |    401 | `OAUTH_AUTHENTICATION_FAILED` | Offer to start provider sign-in again. |
| Unexpected failure                                                                     |    500 | `INTERNAL_ERROR`              | Offer to start provider sign-in again. |

Only a request without a provider result redirects. A start route never
completes or fails a provider sign-in on its own, so it never calls the
provider with a provider result.

The requested provider scopes currently include:

```text
email
profile
```

Exact provider URL and query parameters are provider and Passport infrastructure details, not Huddle's public application contract.

## Google OAuth Callback

State: Implemented; provider-environment dependent  
Authentication: Verified Google OAuth callback

```http
GET /auth/oauth/google/callback
```

Current success:

```http
200 OK
```

Current response:

```json
{
  "accessToken": "jwt-access-token",
  "refreshToken": "opaque-refresh-token"
}
```

Errors (codes and messages in [Error Responses](#error-responses)):

| Situation                                                                                                                                                                                                                                                                                                                                 | Status | Code                          | Consumer action                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -----: | ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| Any of: a provider `error` in the query, including `access_denied`; no provider result at all; the provider rejects the `code`; another provider call fails; the provider profile has no email; the provider identity cannot be safely linked to an account, including a concurrent first sign-in with the same email that loses the race |    401 | `OAUTH_AUTHENTICATION_FAILED` | Offer to start provider sign-in again.                                                               |
| The database is unavailable                                                                                                                                                                                                                                                                                                               |    503 | `DEPENDENCY_UNAVAILABLE`      | Do not assume whether an account was created or linked; offer to start provider sign-in again later. |
| Unexpected failure, including a malformed provider profile response                                                                                                                                                                                                                                                                       |    500 | `INTERNAL_ERROR`              | Do not assume whether an account was created or linked; offer to start provider sign-in again.       |

The callback never starts a new provider flow. A lost first sign-in race is
`401` only within the [Known Limits](#known-limits).

Current account-linking behavior requires the provider email and existing Huddle email to satisfy Identity's verification rules.

The callback currently returns the token pair as JSON. If a future frontend redirect or cookie-based handoff replaces this behavior, its security and contract must be reviewed explicitly.

## GitHub OAuth Start

State: Implemented; provider-environment dependent  
Authentication: Public

```http
GET /auth/oauth/github
```

Expected behavior:

```http
302 Redirect
```

The GitHub Passport guard redirects the browser to GitHub's authorization flow.

Errors: as for [Google OAuth Start](#google-oauth-start).

The requested provider scope currently includes:

```text
user:email
```

## GitHub OAuth Callback

State: Implemented; provider-environment dependent  
Authentication: Verified GitHub OAuth callback

```http
GET /auth/oauth/github/callback
```

Current success:

```http
200 OK
```

Current response:

```json
{
  "accessToken": "jwt-access-token",
  "refreshToken": "opaque-refresh-token"
}
```

Errors: as for [Google OAuth Callback](#google-oauth-callback). For GitHub,
an empty email list is an unexpected failure (`500`).

The callback currently returns JSON tokens and follows the same Identity account-linking rules as Google OAuth.

## Get Current User

State: Transitional implementation  
Authentication: Bearer access token

```http
GET /users/me
Authorization: Bearer <access-token>
```

Current success:

```http
200 OK
```

Current response:

```json
{
  "id": "user-id",
  "email": "ada@example.com",
  "tier": "free"
}
```

Errors (codes and messages in [Error Responses](#error-responses)):

| Situation                                 | Status | Code                      | Consumer action                       |
| ----------------------------------------- | -----: | ------------------------- | ------------------------------------- |
| Missing, invalid, or expired access token |    401 | `AUTHENTICATION_REQUIRED` | Get a new access token, then retry.   |
| Unexpected failure                        |    500 | `INTERNAL_ERROR`          | Retry reading the current user later. |

### Transitional Ownership Note

The current endpoint is implemented by `UsersController` inside Identity and returns a hardcoded Free tier.

This is temporary.

The accepted Phase 4 target is a composed current-user endpoint outside both Identity and Billing:

```text
Application composition root
├── Identity profile-query capability
└── Billing current-subscription or entitlement capability
```

Required target behavior:

- Identity does not import Billing.
- Billing does not import Identity for profile data.
- The authenticated principal supplies the requester identity.
- Billing failure causes the composite endpoint to return `503`.
- Pure Identity authentication endpoints remain independent.

Before Phase 4, the composition root must use a dedicated static Free adapter rather than an inline controller literal.

The Phase 4 response contract must be finalized before replacing the current endpoint.

## Contract Testing Requirements

Each implemented Identity endpoint requires applicable tests for:

- Successful response
- Request validation
- Authentication
- Authorization
- Duplicate request behavior
- Persistence failure translation
- Absence of sensitive response fields

OAuth provider redirects and callbacks require controlled provider tests or an explicitly documented environment validation.

A TypeScript interface written only inside a test does not establish a public HTTP contract. The controller behavior and this document must agree.

## Related Documentation

- [Shared HTTP Contract](http.md)
- [Identity Context](../contexts/identity.md)
- [Identity Phase](../delivery/phases/01-identity.md)
- [Current Status](../delivery/status.md)
- [Security Architecture](../architecture/security.md)
