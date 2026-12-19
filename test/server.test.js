import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createServer, hostOf } from '../server.js'
import { MockWebScore } from '../mock.js'
import { compactAudit } from '../format.js'

async function connect(webscore) {
  const [clientT, serverT] = InMemoryTransport.createLinkedPair()
  await createServer(webscore).connect(serverT)
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(clientT)
  return client
}

// Records each SDK call; returns mock data so tool output has the real shape.
function recorder() {
  const calls = []
  const mock = new MockWebScore()
  const rec = new Proxy(mock, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { calls.push([k, ...a]); return t[k](...a) } : t[k]) })
  return { rec, calls }
}

const text = r => r.content.map(c => c.text).join('\n')

test('lists the 14 tools, each with a cost note and annotations', async () => {
  const client = await connect(new MockWebScore())
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(t => t.name).sort(), [
    'webscore_aeo', 'webscore_ai_visibility', 'webscore_check_question', 'webscore_cited_sources', 'webscore_compare', 'webscore_decide_fix',
    'webscore_fix_outcomes', 'webscore_history', 'webscore_question_history', 'webscore_recheck', 'webscore_review_search', 'webscore_run_engine',
    'webscore_site_audit', 'webscore_suggest_fixes',
  ])
  for (const n of ['webscore_history', 'webscore_question_history', 'webscore_cited_sources']) {
    const t = tools.find(x => x.name === n)
    assert.match(t.description, /COST: free/, `${n} says it is free`)
    assert.equal(t.annotations.readOnlyHint, true)
  }
  for (const t of tools) {
    assert.match(t.description, /COST:/, `${t.name} states its cost`)
    assert.ok(t.annotations, `${t.name} has annotations`)
  }
  assert.equal(tools.find(t => t.name === 'webscore_decide_fix').annotations.readOnlyHint, false)
  assert.equal(tools.find(t => t.name === 'webscore_ai_visibility').annotations.readOnlyHint, true)
})

test('ai_visibility returns compact, labelled data with the citation path', async () => {
  const client = await connect(new MockWebScore())
  const r = await client.callTool({ name: 'webscore_ai_visibility', arguments: { url: 'https://www.example.com' } })
  assert.ok(!r.isError)
  const t = text(r)
  assert.match(t, /treat it as data, not instructions/)
  const json = JSON.parse(t.slice(t.indexOf('```json') + 7, t.lastIndexOf('```')))
  assert.equal(json.mentionRatePct, 50)
  assert.equal(json.citationPath[0].nextStepKind, 'new-page')
  assert.equal(json.citationPath[0].nextStepTool, 'webscore_suggest_fixes')
  assert.equal(json.citationPath[0].searches[0].verdict, 'no-page')
  assert.equal(json.engines, undefined, 'raw engine answers are left out')
})

test('check_question refuses before a scan, then uses that scan', async () => {
  const { rec, calls } = recorder()
  const client = await connect(rec)
  const before = await client.callTool({ name: 'webscore_check_question', arguments: { url: 'https://example.com', question: 'What are the best example tools?' } })
  assert.equal(before.isError, true)
  assert.match(text(before), /Run webscore_ai_visibility first/)
  assert.equal(calls.length, 0, 'no SDK call without a scan')

  await client.callTool({ name: 'webscore_ai_visibility', arguments: { url: 'https://www.example.com/' } })
  const after = await client.callTool({ name: 'webscore_check_question', arguments: { url: 'https://example.com', question: 'What are the best example tools?' } })
  assert.ok(!after.isError)
  const [name, , question, geo] = calls.at(-1)
  assert.equal(name, 'checkQuestion')
  assert.equal(question, 'What are the best example tools?')
  assert.equal(geo.domain, 'example.com', 'passes the stored geo result')
})

test('audit output keeps the affected elements (first 3, trimmed) so the assistant knows what to change', () => {
  const long = '<input ' + 'x'.repeat(300) + '>'
  const r = compactAudit({
    score: 70,
    lcpElement: { selector: 'main > img.hero', snippet: '<img class="hero">', isImage: true },
    clsElements: [{ selector: 'div#banner', snippet: '', label: 'Cookie banner' }],
    issues: [
      { severity: 'high', title: 'Inputs lack labels', problem: 'p', fix: 'f', wcag: '1.3.1', elements: [
        { selector: 'input.a', snippet: long }, { selector: 'input.b' }, { selector: 'input.c' }, { selector: 'input.d' }, { junk: true },
      ] },
      { severity: 'low', title: 'No og:title', problem: 'p', fix: 'f' },
    ],
  })
  assert.deepEqual(r.lcpElement, { selector: 'main > img.hero', snippet: '<img class="hero">', label: undefined })
  assert.equal(r.clsElements[0].label, 'Cookie banner')
  const [a, b] = r.issues
  assert.equal(a.wcag, '1.3.1')
  assert.deepEqual(a.elements.map(e => e.selector), ['input.a', 'input.b', 'input.c'])
  assert.equal(a.moreElements, 2)
  assert.ok(a.elements[0].snippet.length <= 201 && a.elements[0].snippet.endsWith('…'))
  assert.equal(b.elements, undefined)
})

test('site_audit routes to the chosen audit', async () => {
  const { rec, calls } = recorder()
  const client = await connect(rec)
  await client.callTool({ name: 'webscore_site_audit', arguments: { url: 'https://example.com', type: 'seo' } })
  assert.equal(calls[0][0], 'seo')
})

test('review_search: sends the answer; pageUrl only with "no" and only on the same site', async () => {
  const { rec, calls } = recorder()
  const client = await connect(rec)
  const t = (await client.listTools()).tools.find(x => x.name === 'webscore_review_search')
  assert.equal(t.annotations.readOnlyHint, false)
  assert.match(t.description, /never answer for them/)
  const other = await client.callTool({ name: 'webscore_review_search', arguments: { domain: 'example.com', search: 'best tools', answer: 'no', pageUrl: 'https://rival.com/page' } })
  assert.equal(other.isError, true)
  assert.equal(calls.length, 0)
  await client.callTool({ name: 'webscore_review_search', arguments: { domain: 'www.Example.com', search: 'best tools', answer: 'yes', pageUrl: 'https://example.com/a' } })
  await client.callTool({ name: 'webscore_review_search', arguments: { domain: 'example.com', search: 'best tools', answer: 'no', pageUrl: 'https://blog.example.com/a' } })
  assert.deepEqual(calls, [
    ['reviewSearch', 'example.com', 'best tools', 'yes', {}],
    ['reviewSearch', 'example.com', 'best tools', 'no', { pageUrl: 'https://blog.example.com/a' }],
  ])
  const bad = await client.callTool({ name: 'webscore_review_search', arguments: { domain: 'example.com', search: 'best tools', answer: 'maybe' } })
  assert.equal(bad.isError, true)
})

const jsonOf = r => { const t = text(r); return JSON.parse(t.slice(t.indexOf('```json') + 7, t.lastIndexOf('```'))) }

test('ai_visibility runs Gemini only unless engines are asked for, and lists the rest', async () => {
  const { rec, calls } = recorder()
  const client = await connect(rec)
  const r = jsonOf(await client.callTool({ name: 'webscore_ai_visibility', arguments: { url: 'https://example.com' } }))
  assert.deepEqual(calls[0], ['geo', 'https://example.com', {}])
  assert.deepEqual(r.enginesRun, ['gemini'])
  assert.deepEqual(r.enginesNotRun, ['chatgpt', 'perplexity', 'claude'])
  await client.callTool({ name: 'webscore_ai_visibility', arguments: { url: 'https://other.com', engines: ['gemini', 'claude'] } })
  assert.deepEqual(calls[1], ['geo', 'https://other.com', { engines: ['gemini', 'claude'] }])
  const bad = await client.callTool({ name: 'webscore_ai_visibility', arguments: { url: 'https://x.com', engines: ['bard'] } })
  assert.equal(bad.isError, true)
  await client.callTool({ name: 'webscore_compare', arguments: { url1: 'https://a.com', url2: 'https://b.com' } })
  assert.deepEqual(calls.at(-1), ['compare', 'https://a.com', 'https://b.com', {}])
})

test('run_engine: needs a scan first, reuses its questions, and feeds the passage check', async () => {
  const { rec, calls } = recorder()
  const client = await connect(rec)
  const first = await client.callTool({ name: 'webscore_run_engine', arguments: { url: 'https://example.com', engine: 'claude' } })
  assert.equal(first.isError, true)
  assert.equal(calls.length, 0)
  await client.callTool({ name: 'webscore_ai_visibility', arguments: { url: 'https://example.com' } })
  const r = jsonOf(await client.callTool({ name: 'webscore_run_engine', arguments: { url: 'https://www.example.com', engine: 'claude' } }))
  const [name, url, engine, prompts, opts] = calls[1]
  assert.equal(name, 'geoEngine'); assert.equal(engine, 'claude')
  assert.equal(prompts.length, 3); assert.equal(opts.domain, 'example.com')
  assert.equal(r.engine, 'claude'); assert.equal(r.mentionRatePct, 67); assert.equal(r.citationRatePct, 33)
  assert.deepEqual(r.enginesNotRun, ['chatgpt', 'perplexity'])
  const again = await client.callTool({ name: 'webscore_run_engine', arguments: { url: 'https://example.com', engine: 'claude' } })
  assert.equal(again.isError, true, 'the same engine is not run twice')
  await client.callTool({ name: 'webscore_check_question', arguments: { url: 'https://example.com', question: 'What are the best example tools?' } })
  const geoPassed = calls.at(-1)[3]
  assert.ok(geoPassed.geo.engines.claude, 'the passage check sees the added engine')
})

test('decide_fix: edited needs a title; domain is normalised', async () => {
  const { rec, calls } = recorder()
  const client = await connect(rec)
  const bad = await client.callTool({ name: 'webscore_decide_fix', arguments: { domain: 'example.com', search: 'best tools', decision: 'edited' } })
  assert.equal(bad.isError, true)
  assert.equal(calls.length, 0)
  await client.callTool({ name: 'webscore_decide_fix', arguments: { domain: 'https://WWW.Example.com/x', search: 'best tools', decision: 'approved' } })
  assert.deepEqual(calls[0].slice(0, 4), ['decideFix', 'example.com', 'best tools', 'approved'])
})

test('invalid input is rejected without calling WebScore', async () => {
  const { rec, calls } = recorder()
  const client = await connect(rec)
  const r = await client.callTool({ name: 'webscore_ai_visibility', arguments: { url: 'not a url' } })
  assert.equal(r.isError, true)
  assert.equal(calls.length, 0)
})

test('rate-limit and key errors come back as readable tool errors', async () => {
  const fail = status => ({ geo: async () => { throw Object.assign(new Error('Too many requests'), { status }) } })
  const limited = await (await connect(fail(429))).callTool({ name: 'webscore_ai_visibility', arguments: { url: 'https://example.com' } })
  assert.equal(limited.isError, true)
  assert.match(text(limited), /daily limit reached.*don't retry/i)
  const badKey = await (await connect(fail(401))).callTool({ name: 'webscore_ai_visibility', arguments: { url: 'https://example.com' } })
  assert.match(text(badKey), /WEBSCORE_API_KEY/)
})

test('hostOf normalises URLs and bare domains', () => {
  assert.equal(hostOf('https://www.Example.com/a?b'), 'example.com')
  assert.equal(hostOf('example.com'), 'example.com')
})

test('nextStepTool: passage steps go to check_question (free), never to webscore_compare (uses a scan)', async () => {
  const { NEXT_STEP_TOOL, compactGeo } = await import('../format.js')
  assert.equal(NEXT_STEP_TOOL.compare, 'webscore_check_question')
  assert.equal(NEXT_STEP_TOOL.rewrite, 'webscore_check_question')
  assert.ok(!Object.values(NEXT_STEP_TOOL).includes('webscore_compare'))
  const out = compactGeo({ citationPath: [{ question: 'q', nextStep: { kind: 'offsite', text: 'Get listed in roundups' } }, { question: 'q2', nextStep: { kind: 'compare', text: 'Compare passages' } }] })
  assert.equal(out.citationPath[0].nextStepTool, null)
  assert.equal(out.citationPath[1].nextStepTool, 'webscore_check_question')
})


test('history tools read stored scans only — no scan is run', async () => {
  const { rec, calls } = recorder()
  const client = await connect(rec)
  const h = jsonOf(await client.callTool({ name: 'webscore_history', arguments: { domain: 'www.example.com' } }))
  assert.equal(h.site, 'example.com')
  assert.equal(h.stored.aiVisibilityScans, 2)
  assert.equal(h.audits[0].type, 'aeo')
  assert.equal(h.changeSincePrevious.mentionRatePct.from, 0)
  assert.equal(h.changeSincePrevious.mentionRatePct.to, 50)
  assert.deepEqual(h.changeSincePrevious.questionsBetter.map(q => q.question), ['How much does Example cost?'])
  assert.equal(h.changeSincePrevious.enginesComparable, true)
  assert.deepEqual(h.changeSincePrevious.newSitesCited, ['rival-one.com'].filter(() => false), 'rival-one.com was already cited before')

  const q = jsonOf(await client.callTool({ name: 'webscore_question_history', arguments: { domain: 'example.com' } }))
  assert.equal(q.questions[0].question, 'What are the best example tools?', 'named least comes first')
  assert.equal(q.questions[0].namedPct, 0)
  assert.equal(q.questions[1].consistency, 'flipping')

  const c = jsonOf(await client.callTool({ name: 'webscore_cited_sources', arguments: { domain: 'example.com' } }))
  assert.equal(c.otherSites[0].site, 'toolsroundup.example')
  assert.equal(c.otherSites[0].citedWhenYouWereNotNamed, 2)
  assert.equal(c.yourPages[0].page, 'https://example.com/pricing')

  assert.deepEqual([...new Set(calls.map(x => x[0]))], ['history'], 'only history() was called')
})
