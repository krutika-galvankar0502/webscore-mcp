#!/usr/bin/env node
// WebScore MCP server over stdio. stdout carries the protocol — log only with console.error.
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { WebScore } from 'webscore-sdk'
import { createServer, VERSION } from './server.js'
import { MockWebScore } from './mock.js'

const mock = ['1', 'true'].includes(String(process.env.WEBSCORE_MOCK ?? '').toLowerCase())
const apiKey = process.env.WEBSCORE_API_KEY

if (!mock && !apiKey) {
  console.error('webscore-mcp: set WEBSCORE_API_KEY (free key: https://www.webscore.dev/dashboard.html), or WEBSCORE_MOCK=1 to try it with sample data.')
  process.exit(1)
}

const client = mock ? new MockWebScore() : new WebScore(apiKey, { client: `webscore-mcp/${VERSION}`, ...(process.env.WEBSCORE_BASE_URL ? { baseUrl: process.env.WEBSCORE_BASE_URL } : {}) })
const server = createServer(client)
await server.connect(new StdioServerTransport())
console.error(`webscore-mcp ${VERSION} running on stdio${mock ? ' (mock data)' : ''}`)
