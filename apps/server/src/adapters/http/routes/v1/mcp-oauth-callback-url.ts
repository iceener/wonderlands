const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1'])

const firstForwardedValue = (value: string | null | undefined): string | null => {
  const first = value?.split(',')[0]?.trim()
  return first ? first : null
}

export const resolveMcpOauthCallbackUrl = (input: {
  apiBasePath: string
  forwardedHost?: string | null
  forwardedProto?: string | null
  preferHttpsForPublicHosts?: boolean
  publicUrl?: string | null
  requestUrl: string
}): string => {
  const callbackPath = `${input.apiBasePath}/mcp/oauth/callback`

  if (input.publicUrl) {
    return new URL(callbackPath, input.publicUrl).toString()
  }

  const requestUrl = new URL(input.requestUrl)
  const forwardedProto = firstForwardedValue(input.forwardedProto)?.replace(/:$/, '')
  const forwardedHost = firstForwardedValue(input.forwardedHost)
  const host = forwardedHost ?? requestUrl.host
  const proto = forwardedProto ?? requestUrl.protocol.replace(':', '')
  const originUrl = new URL(`${proto}://${host}`)

  if (
    input.preferHttpsForPublicHosts &&
    originUrl.protocol === 'http:' &&
    !LOOPBACK_HOSTS.has(originUrl.hostname)
  ) {
    originUrl.protocol = 'https:'
  }

  return new URL(callbackPath, originUrl).toString()
}
