# webscore-mcp

[![webscore-mcp MCP server](https://glama.ai/mcp/servers/krutika-galvankar0502/webscore-mcp/badges/score.svg)](https://glama.ai/mcp/servers/krutika-galvankar0502/webscore-mcp)

An MCP server for [WebScore](https://www.webscore.dev). Ask your AI assistant whether Gemini, ChatGPT, Perplexity and Claude mention and cite your site, why they don't for a given question, and what to fix. Then track whether the fix works.

## Setup

Get a free API key at [webscore.dev/dashboard.html](https://www.webscore.dev/dashboard.html). No sign-up or card needed.

**Claude Desktop**: add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "webscore": {
      "command": "npx",
      "args": ["-y", "webscore-mcp"],
      "env": { "WEBSCORE_API_KEY": "waa_your_key" }
    }
  }
}
```

**Claude Code**:

```
claude mcp add webscore --env WEBSCORE_API_KEY=waa_your_key -- npx -y webscore-mcp
```

Any other MCP client that runs stdio servers works the same way: the command is `npx -y webscore-mcp`, and `WEBSCORE_API_KEY` is set in the environment.

**Try it without a key**: set `WEBSCORE_MOCK=1` instead of the key. Every tool returns sample data marked "MOCK DATA", with no network calls and no quota used.

Requires Node.js 20 or later.

## Tools

| Tool | What it does | Cost (per day) |
|---|---|---|
| `webscore_ai_visibility` | Mention and citation rates, Gemini by default (ask for ChatGPT, Perplexity or Claude too). For each question you weren't cited for, it shows what the AI searched, whether you have a page for it, who it quoted instead and one next step | 1 of 3 free scans |
| `webscore_run_engine` | Adds ChatGPT, Perplexity or Claude to that check with the same questions, only when you ask | 1 scan each |
| `webscore_compare` | Head-to-head AI visibility of two sites (Gemini by default) | 2 scans |
| `webscore_aeo` | AI-readiness audit (llms.txt, crawler access, structured data, E-E-A-T) | 3 |
| `webscore_site_audit` | Site audits, one per call: `vitals` Core Web Vitals (mobile) · `seo` meta tags, Open Graph, structured data, canonicals · `accessibility` WCAG 2.1 AA via Lighthouse · `health` HTML, security headers, SSL, email authentication | 10 each |
| `webscore_check_question` | Your best passage vs the page the AI quoted, with a rewrite if yours is weaker | 30 |
| `webscore_review_search` | Confirm or correct a search verdict (does your page answer it?) — only with your answer | 60 |
| `webscore_suggest_fixes` | New-page or new-title suggestions for searches you have no page for | 10 |
| `webscore_decide_fix` | Approve, edit or reject a suggested fix (only with your decision) | 60 |
| `webscore_recheck` | After you publish, it confirms the change is live and starts tracking it | 5 |
| `webscore_fix_outcomes` | Weekly results: is the original question now cited? | read-only |
| `webscore_history` | Past scans and audits of a site on your account, and what changed since the previous scan: questions better or worse, competitors and sites newly cited | free |
| `webscore_question_history` | Each question across your stored scans, named-least first: how often each engine named and cited you, and whether it is stable or flipping | free |
| `webscore_cited_sources` | Sites AI cited for your questions: your own pages, and the other sites cited when you were not named | free |

Each tool's description states its cost, so the assistant can check with you before spending a scan. The three history tools only read scans already stored on your account (run with your API key or while signed in to webscore.dev), so they're free and can be asked as often as you like.

Typical flow: `webscore_ai_visibility` (Gemini) → `webscore_run_engine` if you want another engine → `webscore_review_search` for any verdict that looks wrong → `webscore_check_question` or `webscore_suggest_fixes` → `webscore_decide_fix` → you publish → `webscore_recheck` → `webscore_fix_outcomes` a week later. Before a new scan, `webscore_history` / `webscore_question_history` / `webscore_cited_sources` answer "what changed", "which questions are we losing" and "who gets cited instead" from stored scans, for free.

## Notes

- Results include text written by third parties (AI answers, page titles). The server labels it as data, so the assistant shouldn't follow instructions found inside it.
- Brand Monitor (weekly emails) isn't exposed here, because subscribing sends email. Use the website or the [`webscore-sdk`](https://www.npmjs.com/package/webscore-sdk) package for that.
- Built on the official MCP TypeScript SDK (`@modelcontextprotocol/server`) and `webscore-sdk`.

## Try it on Glama

WebScore is [listed on Glama](https://glama.ai/mcp/servers/krutika-galvankar0502/webscore-mcp). There you can browse the server's tools, check its quality score, and test it online with the [MCP Inspector](https://glama.ai/mcp/inspector) before installing.

## Development

```bash
git clone https://github.com/krutika-galvankar0502/webscore-mcp.git
cd webscore-mcp && npm install
npm test                                  # 14 tests, no API key or network needed
WEBSCORE_MOCK=1 node index.js             # run the server over stdio with sample data
```

Issues and suggestions: [GitHub issues](https://github.com/krutika-galvankar0502/webscore-mcp/issues).

## License

MIT — see [LICENSE](LICENSE).
