// WEBSCORE_MOCK=1: canned results in the real shapes, so the server can be tried in an MCP client
// or MCP Inspector with no API key, no network calls and no scan quota used.

const MOCK_NOTE = 'MOCK DATA — WEBSCORE_MOCK is set, so no real scan ran.'
const host = u => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return String(u) } }
const wait = () => new Promise(r => setTimeout(r, 50))

export class MockWebScore {
  async geo(url, { engines } = {}) {
    await wait()
    const domain = host(url)
    const ran = engines?.length ? engines : ['gemini']
    return {
      url, brand: 'Example', domain, scannedAt: new Date().toISOString(),
      enginesRun: ran, enginesNotRun: ['gemini', 'chatgpt', 'perplexity', 'claude'].filter(e => !ran.includes(e)),
      prompts: [
        { prompt: 'What are the best example tools?', stage: 'awareness' },
        { prompt: 'Is Example good for small teams?', stage: 'consideration' },
        { prompt: 'How much does Example cost?', stage: 'decision' },
      ],
      geo: {
        mentionRate: 0.5, citationRate: 0.4, sentiment: 'positive', mentionCount: 5, totalQueries: 10,
        summary: `${MOCK_NOTE} Example is mentioned in half of AI answers but missed on "best tools" questions.`,
        funnelStats: { awareness: { mentioned: 0, total: 3 }, consideration: { mentioned: 2, total: 3 }, decision: { mentioned: 3, total: 4 } },
        engines: {},
        searches: { noReadableContent: false, pagesChecked: 8, pagesReadable: 8, results: [
          { subQuery: 'best example tools 2026', verdict: 'no-page', url: null, pageTitle: null, evidence: '' },
          { subQuery: 'example pricing', verdict: 'covered', url: `https://${domain}/pricing`, pageTitle: 'Pricing', evidence: 'Plans start at…' },
        ] },
        brandRisk: { hasRisk: false, commonWordRisk: false, competingDomains: [] },
        competitors: { namedInstead: { answers: 3, names: [{ name: 'Rival One', count: 3 }, { name: 'Rival Two', count: 2 }] }, namedAlongside: { answers: 2, names: [] } },
        trend: [{ weekStart: '2026-12-14', scannedAt: new Date().toISOString(), mentionRate: 0.5, citationRate: 0.4, engines: 4 }],
      },
      citationPath: [{
        question: 'What are the best example tools?', stage: 'awareness', status: 'missed',
        engines: { gemini: { mentioned: false, cited: false }, claude: { mentioned: false, cited: false } },
        searches: [{ search: 'best example tools 2026', engine: 'gemini', verdict: 'no-page', page: null }],
        quotedSites: ['rival-one.com', 'toolsroundup.example'],
        nextStep: { checkpoint: 2, kind: 'new-page', text: 'No page on your site answers "best example tools 2026" — add a comparison page.', search: 'best example tools 2026' },
      }],
      missedQuestions: ['What are the best example tools?'],
      promptOverride: false,
      usage: { scansToday: 1, limit: 3, tier: 'free' },
      mock: true,
    }
  }
  async geoEngine(url, engine, prompts) {
    await wait()
    return { available: true, error: null, note: MOCK_NOTE, results: (prompts ?? []).map((p, i) => ({
      prompt: p.prompt ?? p, stage: p.stage ?? null, available: true, mentioned: i > 0, cited: i === 2,
      subQueries: engine === 'claude' || engine === 'gemini' ? [`${p.prompt ?? p} 2026`] : null,
    })) }
  }
  async compare(url1, url2) {
    await wait()
    const s = (u, m) => ({ brand: host(u), domain: host(u), mentionRate: m, citationRate: m - 0.1, sentiment: 'neutral', totalQueries: 10 })
    return { url1, url2, winner: 'site2', summary: `${MOCK_NOTE} site2 is mentioned more often.`, site1: s(url1, 0.4), site2: s(url2, 0.6), engineHeadToHead: {}, scannedAt: new Date().toISOString(), mock: true }
  }
  async aeo() { await wait(); return { score: 72, summary: MOCK_NOTE, issues: [{ severity: 'medium', category: 'eeat', title: 'Missing author byline', problem: 'No author found.', fix: 'Add an author name and Person schema.' }], strengths: ['llms.txt present'], mock: true } }
  async health() { return this._audit('health') }
  async vitals() { return this._audit('vitals') }
  async seo() { return this._audit('seo') }
  async accessibility() {
    await wait()
    return { score: 88, summary: `${MOCK_NOTE} (accessibility)`, mock: true, issues: [{ severity: 'high', wcag: '1.1.1 Non-text Content', title: 'Images without alt text', problem: 'Screen readers cannot describe these images.', fix: 'Add a short alt attribute describing each image.', elements: [{ selector: 'main > img.hero', snippet: '<img class="hero" src="/hero.png">' }] }] }
  }
  async _audit(type) { await wait(); return { score: 90, summary: `${MOCK_NOTE} (${type})`, issues: [], mock: true } }
  async checkQuestion(url, question) { await wait(); return { question, verdict: 'behind', yourPassage: 'Example helps teams…', quotedPassage: 'Rival One is the best…', suggestedRewrite: 'Example is a … tool that …', note: MOCK_NOTE } }
  async suggestFixes() { await wait(); return { fixes: [{ subQuery: 'best example tools 2026', verdict: 'no-page', url: null, currentTitle: null, fix: { type: 'new-page', title: 'Best example tools in 2026 compared', h1: 'Best example tools in 2026', sections: ['Comparison table', 'Who each tool is for'] } }], note: MOCK_NOTE } }
  async decideFix(domain, search, decision) { await wait(); return { ok: true, domain, subQuery: search, decision, note: MOCK_NOTE } }
  async reviewSearch(domain, search, answer, { pageUrl } = {}) { await wait(); return { ok: true, counted: true, label: answer === 'yes' ? 'covered' : (pageUrl ? 'covered' : 'no-page'), note: MOCK_NOTE } }
  async recheck() { await wait(); return { coverage: null, changed: [], trackingStarted: [], notVisible: ['best example tools 2026'], note: MOCK_NOTE } }
  async fixOutcomes() { await wait(); return { outcomes: [], note: MOCK_NOTE } }
  async history({ domain } = {}) {
    await wait()
    const d = domain || 'example.com', day = 86_400_000, now = Date.UTC(2026, 11, 18)
    const ans = (engine, query, mentioned, cited, checkedAt, nonBrand = []) => ({
      engine, query, stage: null, mentioned, cited, misidentified: false, checkedAt,
      citedUrls: cited ? [`https://${d}/pricing`] : [], competitorsMentioned: mentioned ? [] : ['Rival One'],
      nonBrandCitations: nonBrand, subQueries: null,
    })
    const q1 = 'What are the best example tools?', q2 = 'How much does Example cost?'
    const scan = (ts, rate, cite, answers) => ({ agent: 'geo', mock: true, url: `https://${d}`, domain: d, brand: 'Example', timestamp: ts, mentionRate: rate, citationRate: cite, sentiment: 'positive', totalQueries: answers.length, geoEnginesUsed: ['gemini'], geoQueryResults: answers })
    return { tier: 'free', traces: [
      scan(now, 50, 50, [ans('gemini', q1, false, false, 'c3', ['https://toolsroundup.example/best', 'https://rival-one.com/']), ans('gemini', q2, true, true, 'c4')]),
      { agent: 'aeo', mock: true, url: `https://${d}`, domain: d, timestamp: now - 2 * day, score: 72 },
      scan(now - 7 * day, 0, 0, [ans('gemini', q1, false, false, 'c1', ['https://toolsroundup.example/best']), ans('gemini', q2, false, false, 'c2', ['https://rival-one.com/pricing'])]),
    ] }
  }
}
