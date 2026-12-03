import { describe, expect, it } from 'vitest'

import { ownerFromMcpToken } from './mcp-token'

const TOKEN = 'm'.repeat(40)
const env = { LOOPGTM_MCP_TOKEN: TOKEN }
const req = (url: string, authorization?: string) => ({
  url,
  headers: authorization ? { authorization } : {},
})

describe('the MCP token', () => {
  it('signs in a call to an agent MCP endpoint that carries it', () => {
    expect(ownerFromMcpToken(req('/api/agents/chat/mcp', `Bearer ${TOKEN}`), env)).toBe(true)
    expect(ownerFromMcpToken(req('/api/agents/chat/mcp?x=1', `bearer ${TOKEN}`), env)).toBe(true)
  })

  it('opens nothing but the MCP endpoints', () => {
    expect(ownerFromMcpToken(req('/api/queue', `Bearer ${TOKEN}`), env)).toBe(false)
    expect(ownerFromMcpToken(req('/api/agents/chat', `Bearer ${TOKEN}`), env)).toBe(false)
    expect(ownerFromMcpToken(req('/api/agents/chat/mcp/x', `Bearer ${TOKEN}`), env)).toBe(false)
  })

  it('refuses a wrong or missing token', () => {
    expect(ownerFromMcpToken(req('/api/agents/chat/mcp', 'Bearer wrong'), env)).toBe(false)
    expect(ownerFromMcpToken(req('/api/agents/chat/mcp'), env)).toBe(false)
  })

  it('opens nothing while the token is unset or shorter than 32 characters', () => {
    expect(ownerFromMcpToken(req('/api/agents/chat/mcp', 'Bearer '), {})).toBe(false)
    expect(
      ownerFromMcpToken(req('/api/agents/chat/mcp', 'Bearer short'), {
        LOOPGTM_MCP_TOKEN: 'short',
      }),
    ).toBe(false)
  })
})
