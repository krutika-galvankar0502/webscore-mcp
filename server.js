import { McpServer } from '@modelcontextprotocol/server'
import * as z from 'zod/v4'
import { asData, asError, compactGeo, compactCompare, compactAudit, compactEngine } from './format.js'
import { historySummary, questionHistory, citedSources } from './history.js'

export const VERSION = '0.3.0'

const url = z.string().url().describe('Full URL of the site, e.g. https://example.com')
const domain = z.string().min(3).max(200).describe('Domain of a site you already scanned, e.g. example.com')
const engineList = z.array(z.enum(['gemini', 'chatgpt', 'perplexity', 'claude'])).max(4).optional()

export const hostOf = u => {
  try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase() }
  catch { return String(u).toLowerCase().replace(/^www\./, '') }
}

// client: a WebScore SDK instance (or the mock). One server per client; it remembers the last
// AI-visibility result per site, because the passage check needs that scan's answers.
export function createServer(client) {
  const server = new McpServer({ name: 'webscore', version: VERSION })
  const lastGeo = new Map()

  const run = async (label, fn, compact = x => x) => {
    try { return asData(label, compact(await fn())) } catch (e) { return asError(e) }
  }

  server.registerTool('webscore_ai_visibility', {
    title: 'Check AI visibility',
    description: 'Asks AI engines buyer questions about the site\'s brand and reports how often they mention and cite it. Runs Gemini only unless the user asks for more engines (engines: chatgpt, perplexity, claude). After showing the results, offer to check the engines in enginesNotRun with webscore_run_engine, one at a time, and only run them if the user says yes. For every question it isn\'t cited for: the searches the AI ran, whether the site has a page for each, the sites quoted instead, and one next step with nextStepTool, the tool that carries it out (null when it needs off-site work). Each search has a verdict (covered / title-gap / no-page) the user can confirm or correct with webscore_review_search. COST: uses 1 of the user\'s 3 free scans per day and takes 30–90 seconds — confirm with the user before running it, and don\'t re-run it for the same site in one conversation.',
    inputSchema: z.object({ url, engines: engineList.describe('Optional. Engines to run; default is Gemini only. Only add more when the user asks.') }),
    annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: true },
  }, async ({ url, engines }) => run(`AI visibility for ${hostOf(url)}`, async () => {
    const r = await client.geo(url, engines?.length ? { engines } : {})
    lastGeo.set(hostOf(r?.domain ?? url), r)
    return r
  }, compactGeo))

  server.registerTool('webscore_run_engine', {
    title: 'Check one more AI engine',
    description: 'Adds one AI engine (chatgpt, perplexity, claude, or gemini) to the last webscore_ai_visibility result for this site, asking it the same questions so the results compare. Only run it when the user asks for that engine — offer the ones in enginesNotRun, don\'t run them all unasked. Its answers are added to the stored result, so webscore_check_question can use them. COST: uses 1 of the user\'s daily scans per engine; takes 20–60 seconds.',
    inputSchema: z.object({ url, engine: z.enum(['gemini', 'chatgpt', 'perplexity', 'claude']) }),
    annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: true },
  }, async ({ url, engine }) => {
    const key = hostOf(url)
    const geo = lastGeo.get(key)
    if (!geo) return asError(new Error(`No AI-visibility result for ${key} in this conversation yet. Run webscore_ai_visibility first — the extra engine answers that scan's questions.`))
    if (!Array.isArray(geo.prompts) || !geo.prompts.length) return asError(new Error('That scan didn\'t return its questions, so another engine can\'t be added to it. Run webscore_ai_visibility again with engines including ' + engine + '.'))
    if (geo.geo?.engines?.[engine]) return asError(new Error(`${engine} is already in this result.`))
    return run(`${engine} answers for ${key}`, async () => {
      const r = await client.geoEngine(url, engine, geo.prompts, { brand: geo.brand, domain: geo.domain })
      // Keep the stored scan complete, so the passage check sees this engine's answers too.
      geo.geo = { ...(geo.geo ?? {}), engines: { ...(geo.geo?.engines ?? {}), [engine]: r } }
      geo.enginesRun = [...new Set([...(geo.enginesRun ?? []), engine])]
      geo.enginesNotRun = (geo.enginesNotRun ?? []).filter(e => e !== engine)
      return { engine, ...r, enginesNotRun: geo.enginesNotRun }
    }, compactEngine)
  })

  server.registerTool('webscore_compare', {
    title: 'Compare AI visibility of two sites',
    description: 'Head-to-head AI visibility of two whole sites (e.g. the user\'s site and a competitor): mention and citation rates per engine, and a winner. Not for comparing passages — for a citationPath step, use the tool named in its nextStepTool. COST: uses 2 of the user\'s daily scans (one per site), Gemini only unless engines is set; takes up to 90 seconds — confirm before running.',
    inputSchema: z.object({ url1: url, url2: url, engines: engineList.describe('Optional. Engines to run for both sites; default is Gemini only.') }),
    annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: true },
  }, async ({ url1, url2, engines }) => run(`AI visibility: ${hostOf(url1)} vs ${hostOf(url2)}`, () => client.compare(url1, url2, engines?.length ? { engines } : {}), compactCompare))

  server.registerTool('webscore_aeo', {
    title: 'AI readiness audit (AEO)',
    description: 'Technical AI-readiness audit: llms.txt, AI crawler access, structured data, E-E-A-T signals, answer formatting. Returns a 0–100 score and issues with fixes. COST: 3 per day per user; takes up to 60 seconds.',
    inputSchema: z.object({ url }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  }, async ({ url }) => run(`AEO audit for ${hostOf(url)}`, () => client.aeo(url), compactAudit))

  server.registerTool('webscore_site_audit', {
    title: 'Site audit',
    description: 'One of WebScore\'s site audits. health: HTML, security headers, SSL, email authentication. vitals: Core Web Vitals (mobile). seo: meta tags, Open Graph, structured data, canonicals. accessibility: WCAG 2.1 AA via Lighthouse. Where the audit finds them, issues list the affected elements (CSS selector + HTML snippet), and vitals gives lcpElement and clsElements — use these to find the code to change. COST: free, 10 of each per day; takes up to 2 minutes.',
    inputSchema: z.object({ url, type: z.enum(['health', 'vitals', 'seo', 'accessibility']).describe('Which audit to run') }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  }, async ({ url, type }) => run(`${type} audit for ${hostOf(url)}`, () => client[type](url), compactAudit))

  server.registerTool('webscore_check_question', {
    title: 'Check one question\'s passage',
    description: 'For one question from webscore_ai_visibility\'s citationPath: compares the site\'s best passage with the page the AI quoted, and suggests a rewrite when the site\'s passage is weaker. Requires webscore_ai_visibility to have run for this site earlier in this conversation. COST: free, 30 per day; takes up to 2 minutes.',
    inputSchema: z.object({ url, question: z.string().min(5).max(300).describe('The question exactly as it appears in citationPath') }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  }, async ({ url, question }) => {
    const geo = lastGeo.get(hostOf(url))
    if (!geo) return asError(new Error(`No AI-visibility result for ${hostOf(url)} in this conversation yet. Run webscore_ai_visibility first — the passage check uses that scan's answers.`))
    return run(`Passage check for "${question}"`, () => client.checkQuestion(url, question, geo))
  })

  server.registerTool('webscore_review_search', {
    title: 'Review a search verdict',
    description: 'Saves the user\'s review of one search from webscore_ai_visibility: is its verdict right (covered = the matched page answers the search; title-gap / no-page = the site has no page that clearly answers it)? Show the user the search, the verdict and the matched page, and ask. Only call this with the user\'s own explicit answer — never answer for them; if they skip or are unsure, don\'t call it. answer "yes" = the verdict is right; "no" = it is wrong — and if a page on the site does answer the search, pass it as pageUrl (required when the verdict is no-page). Answers go to the same place as reviews on webscore.dev; a verified site owner\'s answer becomes a label, anyone else\'s counts as feedback. COST: free, 60 per day.',
    inputSchema: z.object({
      domain,
      search: z.string().min(2).max(300).describe('The search exactly as returned by webscore_ai_visibility'),
      answer: z.enum(['yes', 'no']).describe('"yes" = the verdict is right, "no" = it is wrong'),
      pageUrl: z.string().url().max(500).optional().describe('Only with "no": a page on the same site that answers the search'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ domain, search, answer, pageUrl }) => {
    const host = hostOf(domain)
    if (pageUrl && answer === 'yes') pageUrl = undefined
    if (pageUrl && hostOf(pageUrl) !== host && !hostOf(pageUrl).endsWith(`.${host}`)) return asError(new Error(`pageUrl must be a page on ${host}.`))
    return run(`Search review saved for ${host}`, () => client.reviewSearch(host, search, answer, pageUrl ? { pageUrl } : {}))
  })

  server.registerTool('webscore_suggest_fixes', {
    title: 'Suggest search fixes',
    description: 'For searches the AI ran where the site has no page, or a page whose title doesn\'t say it answers the search: a suggested new page or new title. Run webscore_ai_visibility for the site first. COST: free, 10 per day.',
    inputSchema: z.object({ domain }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ domain }) => run(`Suggested fixes for ${hostOf(domain)}`, () => client.suggestFixes(hostOf(domain))))

  server.registerTool('webscore_decide_fix', {
    title: 'Approve, edit or reject a fix',
    description: 'Records the user\'s decision on a suggested fix. Only call this with the user\'s explicit decision — never decide for them. Approved fixes are tracked: after the user publishes the change, webscore_recheck confirms it is live and weekly checks show whether the original question gets cited. COST: free, 60 per day.',
    inputSchema: z.object({
      domain,
      search: z.string().min(2).max(300).describe('The subQuery of the fix, exactly as returned by webscore_suggest_fixes'),
      decision: z.enum(['approved', 'edited', 'rejected']),
      title: z.string().max(200).optional().describe('Required when decision is "edited": the page title the user wants'),
      h1: z.string().max(200).optional().describe('Optional, for "edited": the page heading'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ domain, search, decision, title, h1 }) => {
    if (decision === 'edited' && !title?.trim()) return asError(new Error('An edited fix needs a title.'))
    return run(`Fix decision recorded for ${hostOf(domain)}`, () => client.decideFix(hostOf(domain), search, decision, { title, h1 }))
  })

  server.registerTool('webscore_recheck', {
    title: 'Re-check pages after publishing',
    description: 'After the user publishes a fix, re-reads the site\'s pages. Tracking of an approved fix starts only when the change is visible on the live page (notVisible lists the ones that aren\'t yet). COST: free, 5 per day — run it once after publishing, not repeatedly.',
    inputSchema: z.object({ domain }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async ({ domain }) => run(`Re-check for ${hostOf(domain)}`, () => client.recheck(hostOf(domain))))

  server.registerTool('webscore_fix_outcomes', {
    title: 'Fix results',
    description: 'Approved fixes and their weekly results: whether the original question is now cited. COST: free, read-only.',
    inputSchema: z.object({ domain }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ domain }) => run(`Fix results for ${hostOf(domain)}`, () => client.fixOutcomes(hostOf(domain))))

  // ── Stored history (0.3.0): free — reads this account's saved scans, runs nothing ──────────
  const FREE = 'COST: free — reads scans already stored on this account (run with this API key or while signed in to webscore.dev); runs no scan and uses no quota. Prefer it over a new scan when the user asks about past results or trends.'
  const fromHistory = async (domain, fn) => {
    const { traces } = await client.history({ domain: hostOf(domain) })
    return fn(traces, hostOf(domain))
  }

  server.registerTool('webscore_history', {
    title: 'Past scans and what changed',
    description: `Past AI-visibility scans and audits of a site on this account, newest first: date, mention and citation rates, engines, audit scores. changeSincePrevious compares the latest two AI-visibility scans: questions that got better or worse, competitors newly named, sites newly cited. If enginesComparable is false, say the rate change partly comes from different engines running. ${FREE}`,
    inputSchema: z.object({ domain, limit: z.number().int().min(1).max(50).optional().describe('How many past scans to list (default 10)') }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ domain, limit }) => run(`Stored history for ${hostOf(domain)}`, () => fromHistory(domain, (t, h) => historySummary(t, h, { limit }))))

  server.registerTool('webscore_question_history', {
    title: 'Each question over time',
    description: `Every question asked about the site across its stored AI-visibility scans, named-least first: how many answers, how often the brand was named and cited, per engine, and whether the result is stable or flipping between scans. Use it to pick the questions to work on, then webscore_ai_visibility (a new scan) only if the user wants current results. ${FREE}`,
    inputSchema: z.object({ domain, limit: z.number().int().min(1).max(60).optional().describe('How many questions to list (default 25)') }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ domain, limit }) => run(`Question history for ${hostOf(domain)}`, () => fromHistory(domain, (t, h) => questionHistory(t, h, { limit }))))

  server.registerTool('webscore_cited_sources', {
    title: 'Sites AI cites for your questions',
    description: `Which pages AI answers cited across the site's stored scans: the site's own pages, and other sites, sorted by how often they were cited in answers that did not name the brand — the sites AI relies on instead (candidates for outreach, or for a better page on the user's site). Don't claim those sites never mention the brand; the data only says the answer didn't. ${FREE}`,
    inputSchema: z.object({ domain, limit: z.number().int().min(1).max(50).optional().describe('How many sites/pages to list (default 20)') }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ domain, limit }) => run(`Cited sources for ${hostOf(domain)}`, () => fromHistory(domain, (t, h) => citedSources(t, h, { limit }))))

  return server
}
