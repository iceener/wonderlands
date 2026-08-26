import {
  ProtocolError,
  ProtocolErrorCode,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  UnauthorizedError,
} from '@modelcontextprotocol/client'

import type { DomainError } from '../../shared/errors'

const OAUTH_CHALLENGE_MESSAGE = /unauthorized|401|invalid_token|www-authenticate/i

export const isMcpOAuthChallenge = (error: unknown): boolean => {
  if (UnauthorizedError.isInstance(error)) {
    return true
  }

  if (SdkHttpError.isInstance(error) && error.status === 401) {
    return true
  }

  const message = error instanceof Error ? error.message : String(error)
  return OAUTH_CHALLENGE_MESSAGE.test(message)
}

export const toMcpDomainError = (serverId: string, error: unknown): DomainError => {
  if (SdkHttpError.isInstance(error)) {
    if (error.status === 408 || error.status === 504) {
      return {
        message: `MCP server ${serverId} timed out`,
        type: 'timeout',
      }
    }

    return {
      message: `MCP server ${serverId} returned HTTP ${error.status}: ${error.message}`,
      provider: `mcp:${serverId}`,
      type: 'provider',
    }
  }

  if (UnauthorizedError.isInstance(error)) {
    return {
      message: error.message,
      provider: `mcp:${serverId}`,
      type: 'provider',
    }
  }

  if (SdkError.isInstance(error)) {
    if (error.code === SdkErrorCode.RequestTimeout) {
      return {
        message: `MCP request to ${serverId} timed out`,
        type: 'timeout',
      }
    }

    return {
      message: error.message,
      provider: `mcp:${serverId}`,
      type: 'provider',
    }
  }

  if (ProtocolError.isInstance(error)) {
    switch (error.code) {
      case ProtocolErrorCode.InvalidParams:
        return {
          message: error.message,
          type: 'validation',
        }
      case ProtocolErrorCode.MethodNotFound:
        return {
          message: error.message,
          type: 'not_found',
        }
      default:
        return {
          message: error.message,
          provider: `mcp:${serverId}`,
          type: 'provider',
        }
    }
  }

  if (error instanceof Error) {
    if (error.name === 'AbortError' || /timed? out/i.test(error.message)) {
      return {
        message: error.message,
        type: 'timeout',
      }
    }

    return {
      message: error.message,
      provider: `mcp:${serverId}`,
      type: 'provider',
    }
  }

  return {
    message: `Unknown MCP failure for ${serverId}`,
    provider: `mcp:${serverId}`,
    type: 'provider',
  }
}
