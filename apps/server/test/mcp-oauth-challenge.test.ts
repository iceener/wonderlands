import assert from 'node:assert/strict'
import { SdkErrorCode, SdkHttpError, UnauthorizedError } from '@modelcontextprotocol/client'
import { test } from 'vitest'

import { isMcpOAuthChallenge } from '../src/adapters/mcp/errors'

test('isMcpOAuthChallenge recognizes 2.x UnauthorizedError', () => {
  assert.equal(isMcpOAuthChallenge(new UnauthorizedError()), true)
  assert.equal(isMcpOAuthChallenge(new UnauthorizedError('No auth provider')), true)
})

test('isMcpOAuthChallenge recognizes RFC 6750 invalid_token HTTP 401', () => {
  const error = new SdkHttpError(
    SdkErrorCode.ClientHttpNotImplemented,
    'Error POSTing to endpoint: {"error":"invalid_token","error_description":"Missing Authorization header"}',
    {
      status: 401,
      statusText: 'Unauthorized',
      text: '{"error":"invalid_token","error_description":"Missing Authorization header"}',
    },
  )

  assert.equal(isMcpOAuthChallenge(error), true)
})

test('isMcpOAuthChallenge ignores ordinary transport failures', () => {
  assert.equal(isMcpOAuthChallenge(new Error('Failed to open SSE stream: Not Found')), false)
  assert.equal(
    isMcpOAuthChallenge(
      new SdkHttpError(SdkErrorCode.ClientHttpFailedToOpenStream, 'Failed to open SSE stream', {
        status: 500,
        statusText: 'Internal Server Error',
      }),
    ),
    false,
  )
})
