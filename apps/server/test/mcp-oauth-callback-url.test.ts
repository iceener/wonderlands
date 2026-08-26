import assert from 'node:assert/strict'
import { test } from 'vitest'

import { resolveMcpOauthCallbackUrl } from '../src/adapters/http/routes/v1/mcp-oauth-callback-url'

test('resolveMcpOauthCallbackUrl prefers PUBLIC_URL over the incoming request', () => {
  assert.equal(
    resolveMcpOauthCallbackUrl({
      apiBasePath: '/api',
      publicUrl: 'https://overment.ai',
      requestUrl: 'http://127.0.0.1:3001/api/mcp/servers/mcs_1/oauth/start',
    }),
    'https://overment.ai/api/mcp/oauth/callback',
  )
})

test('resolveMcpOauthCallbackUrl honors forwarded proto and host', () => {
  assert.equal(
    resolveMcpOauthCallbackUrl({
      apiBasePath: '/api',
      forwardedHost: 'overment.ai',
      forwardedProto: 'https',
      requestUrl: 'http://127.0.0.1:3001/api/mcp/servers/mcs_1/oauth/start',
    }),
    'https://overment.ai/api/mcp/oauth/callback',
  )
})

test('resolveMcpOauthCallbackUrl upgrades public http callbacks in production', () => {
  assert.equal(
    resolveMcpOauthCallbackUrl({
      apiBasePath: '/api',
      preferHttpsForPublicHosts: true,
      requestUrl: 'http://overment.ai/api/mcp/servers/mcs_1/oauth/start',
    }),
    'https://overment.ai/api/mcp/oauth/callback',
  )
})

test('resolveMcpOauthCallbackUrl keeps loopback http in production', () => {
  assert.equal(
    resolveMcpOauthCallbackUrl({
      apiBasePath: '/v1',
      preferHttpsForPublicHosts: true,
      requestUrl: 'http://127.0.0.1:3000/v1/mcp/servers/mcs_1/oauth/start',
    }),
    'http://127.0.0.1:3000/v1/mcp/oauth/callback',
  )
})
