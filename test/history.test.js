import { test } from 'node:test'
import assert from 'node:assert/strict'
import { siteTraces, historySummary, questionHistory, citedSources, changeSincePrevious } from '../history.js'

const a = (engine, query, mentioned, cited, checkedAt, extra = {}) => ({ engine, query, mentioned, cited, checkedAt, citedUrls: [], nonBrandCitations: [], competitorsMentioned: [], ...extra })
const geo = (ts, answers, extra = {}) => ({ agent: 'geo', domain: 'www.site.com', timestamp: ts, mentionRate: 0, citationRate: 0, geoQueryResults: answers, ...extra })

test('siteTraces keeps one site (www and subdomains), newest first, ignores other sites', () => {
  const t = [geo(1, []), { agent: 'aeo', url: 'https://blog.site.com/x', timestamp: 3 }, geo(2, [], { domain: 'other.com' }), { agent: 'geo', url: 'https://notsite.com', timestamp: 4 }]
  assert.deepEqual(siteTraces(t, 'site.com').map(x => x.timestamp), [3, 1])
})

test('a cached answer replayed into a later scan is counted once', () => {
  const t = [geo(2, [a('gemini', 'q', false, false, 'same')]), geo(1, [a('gemini', 'q', false, false, 'same')])]
  assert.equal(questionHistory(t, 'site.com').questions[0].answers, 1)
  assert.equal(citedSources(t, 'site.com').answers, 1)
})

test('changeSincePrevious flags a change in engines instead of presenting it as like-for-like', () => {
  const now = geo(2, [a('gemini', 'q', true, false, 'b')], { geoEnginesUsed: ['gemini', 'claude'], mentionRate: 60 })
  const prev = geo(1, [a('gemini', 'q', false, false, 'a')], { geoEnginesUsed: ['gemini'], mentionRate: 20 })
  const c = changeSincePrevious([now, prev])
  assert.equal(c.enginesComparable, false)
  assert.match(c.note, /gemini → gemini, claude/)
  assert.deepEqual(c.questionsBetter, [{ question: 'q', from: 'lost', to: 'partial' }])
  assert.equal(changeSincePrevious([now]), null, 'needs two scans')
})

test('cited sources: own domain never listed as another site; sorted by citations when not named', () => {
  const t = [geo(1, [
    a('gemini', 'q1', false, false, 'x1', { nonBrandCitations: ['https://big.com/a', 'https://www.site.com/p', 'https://big.com/b'] }),
    a('gemini', 'q2', true, true, 'x2', { citedUrls: ['https://site.com/'], nonBrandCitations: ['https://small.com/'] }),
  ])]
  const c = citedSources(t, 'site.com')
  assert.deepEqual(c.otherSites.map(s => s.site), ['big.com', 'small.com'])
  assert.equal(c.otherSites[0].citedInAnswers, 1, 'two pages of one site in one answer count once')
  assert.deepEqual(c.otherSites[0].examplePages, ['https://big.com/a', 'https://big.com/b'])
  assert.equal(c.otherSites[1].citedWhenYouWereNotNamed, 0)
  assert.equal(c.answersCitingYou, 1)
})

test('empty or old history gives an honest note, not zeros that look like results', () => {
  assert.match(historySummary([], 'site.com').note, /No stored scans/)
  assert.match(questionHistory([geo(1, undefined)], 'site.com').note, /no per-question answers/)
  assert.equal(historySummary([], 'site.com').changeSincePrevious, null)
})
