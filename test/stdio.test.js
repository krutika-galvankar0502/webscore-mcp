import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const entry = fileURLToPath(new URL('../index.js', import.meta.url))

test('runs over stdio in mock mode: list tools and call one', async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry], env: { ...process.env, WEBSCORE_MOCK: '1', WEBSCORE_API_KEY: '' } })
  const client = new Client({ name: 'stdio-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    assert.equal(tools.length, 10)
    const r = await client.callTool({ name: 'webscore_ai_visibility', arguments: { url: 'https://example.com' } })
    assert.ok(!r.isError)
    assert.match(r.content[0].text, /MOCK DATA/)
  } finally {
    await client.close()
  }
})

test('exits with a clear message when no API key and no mock', () => {
  const env = { ...process.env }; delete env.WEBSCORE_API_KEY; delete env.WEBSCORE_MOCK
  const r = spawnSync(process.execPath, [entry], { env, encoding: 'utf8', timeout: 10_000 })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /WEBSCORE_API_KEY/)
  assert.equal(r.stdout, '', 'nothing written to stdout (the protocol channel)')
})

test('real (non-mock) mode sends X-WebScore-Client: webscore-mcp/<version> and the key', async () => {
  const { createServer } = await import('node:http')
  const { VERSION } = await import('../server.js')
  const seen = []
  const http = createServer((req, res) => {
    seen.push({ url: req.url, client: req.headers['x-webscore-client'], auth: req.headers.authorization })
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ outcomes: [] }))
  })
  await new Promise(r => http.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${http.address().port}`
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry], env: { PATH: process.env.PATH, WEBSCORE_API_KEY: 'waa_test', WEBSCORE_BASE_URL: base } })
  const client = new Client({ name: 'stdio-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const r = await client.callTool({ name: 'webscore_fix_outcomes', arguments: { domain: 'example.com' } })
    assert.ok(!r.isError, r.content?.[0]?.text)
    assert.equal(seen.length, 1)
    assert.match(seen[0].url, /action=subquery-fix-outcomes/)
    assert.equal(seen[0].client, `webscore-mcp/${VERSION}`)
    assert.equal(seen[0].auth, 'Bearer waa_test')
  } finally {
    await client.close(); http.close()
  }
})
