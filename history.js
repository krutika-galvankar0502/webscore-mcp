// Free tools on the account's stored scan history (GET key-traces): no scan, no AI call, no quota.
// Traces are the account's own — an API key can only read its own. Pure functions on the trace
// list, so they're tested without the network.

export const hostOf = u => {
  try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase() }
  catch { return String(u ?? '').toLowerCase().replace(/^www\./, '') }
}
const dateOf = ts => (typeof ts === 'number' ? new Date(ts).toISOString().slice(0, 10) : null)
const sameSite = (t, host) => {
  const h = hostOf(t?.domain || t?.url || '')
  return !!h && (h === host || h.endsWith(`.${host}`))
}
const STATUS_RANK = { won: 3, partial: 2, lost: 1, error: 0 }

// Newest first, as stored. Only this site's entries.
export function siteTraces(traces, domain) {
  const host = hostOf(domain)
  return (Array.isArray(traces) ? traces : []).filter(t => t && sameSite(t, host))
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
}
const geoTraces = (traces, domain) => siteTraces(traces, domain).filter(t => t.agent === 'geo')

// Every answer in a scan. A cached answer replayed into a later scan has the same checkedAt —
// count it once, so a replay doesn't look like a second, independent result.
function answersOf(geo) {
  const seen = new Set(), out = []
  for (const t of geo) for (const a of t.geoQueryResults ?? []) {
    if (!a?.query || !a?.engine) continue
    const id = a.checkedAt ? `${a.engine}|${a.query}|${a.checkedAt}` : null
    if (id && seen.has(id)) continue
    if (id) seen.add(id)
    out.push({ ...a, ts: t.timestamp })
  }
  return out
}

// One scan's per-question status: queryResults when stored, else built from its answers.
function statusByQuestion(t) {
  const m = new Map()
  if (Array.isArray(t.queryResults) && t.queryResults.length) {
    for (const q of t.queryResults) if (q?.query) m.set(q.query, q.status)
    return m
  }
  for (const a of t.geoQueryResults ?? []) {
    if (!a?.query) continue
    const s = a.mentioned && a.cited ? 'won' : a.mentioned ? 'partial' : 'lost'
    if (!m.has(a.query) || STATUS_RANK[s] > STATUS_RANK[m.get(a.query)]) m.set(a.query, s)
  }
  return m
}
const sitesIn = t => new Set((t.geoQueryResults ?? []).flatMap(a => a.nonBrandCitations ?? []).map(hostOf).filter(Boolean))
const competitorsIn = t => new Set((t.geoQueryResults ?? []).flatMap(a => a.competitorsMentioned ?? []).filter(Boolean))
const enginesOf = t => (Array.isArray(t.geoEnginesUsed) && t.geoEnginesUsed.length ? t.geoEnginesUsed
  : [...new Set((t.geoQueryResults ?? []).map(a => a.engine).filter(Boolean))])

// Latest AI-visibility scan vs the one before it.
export function changeSincePrevious(geo) {
  const [now, prev] = geo
  if (!now || !prev) return null
  const a = statusByQuestion(now), b = statusByQuestion(prev)
  const better = [], worse = []
  for (const [q, s] of a) {
    if (!b.has(q)) continue
    const d = STATUS_RANK[s] - STATUS_RANK[b.get(q)]
    if (d > 0) better.push({ question: q, from: b.get(q), to: s })
    if (d < 0) worse.push({ question: q, from: b.get(q), to: s })
  }
  const prevSites = sitesIn(prev), prevNames = competitorsIn(prev)
  const enginesNow = enginesOf(now), enginesPrev = enginesOf(prev)
  const sameEngines = enginesNow.length === enginesPrev.length && enginesNow.every(e => enginesPrev.includes(e))
  return {
    from: dateOf(prev.timestamp), to: dateOf(now.timestamp),
    mentionRatePct: { from: prev.mentionRate ?? null, to: now.mentionRate ?? null },
    citationRatePct: { from: prev.citationRate ?? null, to: now.citationRate ?? null },
    // Different engines = different questions answered; the rates aren't a like-for-like change.
    enginesComparable: sameEngines,
    ...(sameEngines ? {} : { note: `Engines differ (${enginesPrev.join(', ') || 'unknown'} → ${enginesNow.join(', ') || 'unknown'}), so the rate change partly reflects which engines ran.` }),
    questionsBetter: better.slice(0, 10), questionsWorse: worse.slice(0, 10),
    questionsCompared: [...a.keys()].filter(q => b.has(q)).length,
    newCompetitorsNamed: [...competitorsIn(now)].filter(n => !prevNames.has(n)).slice(0, 8),
    newSitesCited: [...sitesIn(now)].filter(s => !prevSites.has(s)).slice(0, 8),
  }
}

export function historySummary(traces, domain, { limit = 10 } = {}) {
  const host = hostOf(domain)
  const all = siteTraces(traces, host)
  const geo = all.filter(t => t.agent === 'geo')
  return {
    site: host,
    stored: { aiVisibilityScans: geo.length, audits: all.length - geo.length, oldest: dateOf(all.at(-1)?.timestamp), newest: dateOf(all[0]?.timestamp) },
    aiVisibility: geo.slice(0, limit).map(t => ({
      date: dateOf(t.timestamp), mentionRatePct: t.mentionRate ?? null, citationRatePct: t.citationRate ?? null,
      engines: enginesOf(t), answers: t.totalQueries ?? null, sentiment: t.sentiment ?? null,
      missedQuestions: (t.missedQuestions ?? []).length, source: t.source ?? (t.client ? 'api' : null),
    })),
    audits: all.filter(t => t.agent !== 'geo').slice(0, limit).map(t => ({
      date: dateOf(t.timestamp), type: t.agent,
      score: t.score ?? null, ...(t.mobileScore != null ? { mobileScore: t.mobileScore } : {}),
      ...(t.agent === 'technical-scan' ? { healthScore: t.healthScore ?? null, seoScore: t.seoScore ?? null, a11yScore: t.a11yScore ?? null } : {}),
    })),
    changeSincePrevious: changeSincePrevious(geo),
    ...(all.length ? {} : { note: `No stored scans for ${host} on this account. Scans run with this API key or while signed in to webscore.dev are stored.` }),
  }
}

// Each question across every stored scan, per engine: answers, times named, times cited.
export function questionHistory(traces, domain, { limit = 25 } = {}) {
  const host = hostOf(domain)
  const geo = geoTraces(traces, host)
  const byQ = new Map()
  for (const a of answersOf(geo)) {
    const q = byQ.get(a.query) ?? { question: a.query, stage: a.stage ?? null, answers: 0, named: 0, cited: 0, engines: {}, first: a.ts, last: a.ts, misidentified: 0 }
    q.answers++; if (a.mentioned) q.named++; if (a.cited) q.cited++; if (a.misidentified) q.misidentified++
    const e = q.engines[a.engine] ?? { answers: 0, named: 0, cited: 0 }
    e.answers++; if (a.mentioned) e.named++; if (a.cited) e.cited++
    q.engines[a.engine] = e
    q.first = Math.min(q.first ?? a.ts, a.ts); q.last = Math.max(q.last ?? a.ts, a.ts)
    byQ.set(a.query, q)
  }
  // Flips: how often the question's status changed between consecutive scans that asked it.
  const runs = [...geo].reverse().map(statusByQuestion)
  const questions = [...byQ.values()].map(q => {
    const seq = runs.map(m => m.get(q.question)).filter(Boolean)
    let flips = 0
    for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) flips++
    return {
      question: q.question, stage: q.stage, answers: q.answers,
      namedPct: Math.round(q.named / q.answers * 100), citedPct: Math.round(q.cited / q.answers * 100),
      engines: q.engines, scansAsked: seq.length, statusChanges: flips,
      consistency: seq.length < 2 ? 'one scan' : flips === 0 ? 'stable' : flips >= Math.ceil((seq.length - 1) / 2) ? 'flipping' : 'mostly stable',
      latestStatus: seq.at(-1) ?? null, firstAsked: dateOf(q.first), lastAsked: dateOf(q.last),
      ...(q.misidentified ? { misidentifiedAnswers: q.misidentified } : {}),
    }
  }).sort((a, b) => a.namedPct - b.namedPct || b.answers - a.answers)
  return {
    site: host, scans: geo.length, questionsTracked: questions.length,
    // Named least first — the questions to work on.
    questions: questions.slice(0, limit),
    ...(questions.length > limit ? { moreQuestions: questions.length - limit } : {}),
    ...(geo.length && !questions.length ? { note: 'Stored scans for this site have no per-question answers (older scans only kept the overall rates).' } : {}),
    ...(geo.length ? {} : { note: `No stored AI-visibility scans for ${host} on this account.` }),
  }
}

// Sites the AI cited for this site's questions: its own pages, and other sites (with how often they
// were cited in answers that didn't name the brand — candidates for outreach or a better page).
export function citedSources(traces, domain, { limit = 20 } = {}) {
  const host = hostOf(domain)
  const geo = geoTraces(traces, host)
  const answers = answersOf(geo)
  const own = new Map(), other = new Map()
  const bump = (map, key, a, extra = {}) => {
    const s = map.get(key) ?? { answers: 0, questions: new Set(), engines: new Set(), last: 0, ...extra }
    s.answers++; s.questions.add(a.query); s.engines.add(a.engine); s.last = Math.max(s.last, a.ts ?? 0)
    map.set(key, s)
    return s
  }
  for (const a of answers) {
    for (const u of a.citedUrls ?? []) bump(own, u, a)
    for (const site of new Set((a.nonBrandCitations ?? []).map(hostOf).filter(Boolean))) {
      if (site === host || site.endsWith(`.${host}`)) continue
      const s = bump(other, site, a, { whenNotNamed: 0, pages: new Set() })
      if (!a.mentioned) s.whenNotNamed++
      for (const u of a.nonBrandCitations ?? []) if (hostOf(u) === site && s.pages.size < 3) s.pages.add(u)
    }
  }
  const out = (map, isOther) => [...map.entries()].map(([key, s]) => ({
    [isOther ? 'site' : 'page']: key, citedInAnswers: s.answers,
    ...(isOther ? { citedWhenYouWereNotNamed: s.whenNotNamed, examplePages: [...s.pages] } : {}),
    questions: [...s.questions].slice(0, 3), engines: [...s.engines], lastCited: dateOf(s.last),
  })).sort((a, b) => (isOther ? b.citedWhenYouWereNotNamed - a.citedWhenYouWereNotNamed : 0) || b.citedInAnswers - a.citedInAnswers)
  const others = out(other, true)
  return {
    site: host, scans: geo.length, answers: answers.length,
    answersCitingYou: answers.filter(a => a.cited).length,
    yourPages: out(own, false).slice(0, limit),
    // Sorted by how often they were cited when you weren't named: the sites AI relies on instead.
    otherSites: others.slice(0, limit),
    ...(others.length > limit ? { moreSites: others.length - limit } : {}),
    note: 'Only recent scans store cited links: up to 3 of your pages and 5 other links per answer. "Not named" means the answer didn\'t name your brand — the cited page itself may or may not mention you.',
  }
}
