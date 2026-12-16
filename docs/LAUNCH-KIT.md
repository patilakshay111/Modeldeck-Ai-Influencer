# ModelDeck Launch Kit — copy-paste to go viral

Live: https://modeldeck-ai-influencer.onrender.com
Repo: https://github.com/patilakshay111/Modeldeck-Ai-Influencer
Stack: React + Fastify + fal.ai / OpenAI + MCP (36 tools)
Ask: star ⭐, try live demo, pick a `good first issue`.

## 1. X / Twitter (post 2x, 12h apart)

**Post 1 — builder hook:**
> I built ModelDeck — one prompt bar across 50+ image/video/upscale models.
>
> Reusable characters, node-graph canvas, MCP endpoint so Claude can drive it.
>
> No subscription. You pay fal.ai / OpenAI directly, that’s it.
>
> Live: https://modeldeck-ai-influencer.onrender.com
> Code: https://github.com/patilakshay111/Modeldeck-Ai-Influencer
>
> ⭐ if useful, issues/PRs welcome — 6 good first issues open

Attach: docs/studio.png + docs/canvas.png

**Post 2 — dev hook:**
> Devs: ModelDeck exposes the whole studio over MCP — list_models, estimate_cost, generate, job_status, agent_plan/approve.
>
> Point Cursor/Claude at POST /api/mcp and ask “cheapest good still for a lighthouse at dusk”.
>
> Repo has CI, issue templates, 38-check smoke. Good first issues labeled.

## 2. LinkedIn

> I open-sourced ModelDeck, an AI model studio for consistent characters across providers.
>
> What it does:
> - 50+ models behind one prompt bar (fal.ai + Sora)
> - Claim 44 ready-made looks, reuse the same face everywhere
> - Canvas: wire outputs into the next shot
> - Agent: plan → approve → run, with memories/skills/schedules
> - MCP server: 36 tools for AI assistants
>
> Cost model is the differentiator: no credits pack, provider price shown upfront.
>
> Try it live, star if it helps your team prototype faster. Contributors welcome — I respond within 24h.
> Live / Repo links in comments (LinkedIn penalizes links in post).

First comment: live + repo URLs.

## 3. Reddit

**r/SideProject** — title: `I built an open-source AI studio: one prompt bar, 50+ models, reusable characters, MCP support [live demo]`
Body: what / why (killed subscriptions, pay provider directly) / stack / live + repo / ask for brutal feedback on onboarding.

**r/selfhosted** — title: `Self-hostable AI model studio (React+Fastify, Docker) — fal.ai/OpenAI passthrough, no markup`
Body: docker build/run commands, `render.yaml` Blueprint, data lives in `backend/data/` + `storage/`, single instance needed. Ask: what would you self-host first?

**r/StableDiffusion** — focus on character consistency: @-mention face-lock, Templates tab, Canvas chaining. No NSFW promises — spicy models hidden behind flag.

Do NOT cross-post same hour. 1 sub per day, answer every comment in first 6h.

## 4. Hacker News — Show HN (post Tue-Thu 14:00-16:00 UTC)

Title: `Show HN: ModelDeck – One prompt bar across 50+ image/video models, pay providers directly`
Body:
> Hey HN, I built ModelDeck because I was tired of credit packs that hide a 5-18x markup.
> It talks to fal.ai/OpenAI directly, shows provider cost upfront, and keeps characters reusable across every model. Canvas for chaining shots, agent with approve step, MCP for Claude/Cursor.
> Stack: React/Vite + Fastify/TS, JSON-file stores, Docker + Render Blueprint.
> Live demo + repo inside. Roast the onboarding — where did you get stuck?

Be in comments for 4h. No upvote begging.

## 5. Dev.to

Title: `I removed the credit pack from AI generation — pay the provider instead`
Tags: `opensource, ai, react, fastify`
Outline:
1. The markup table (0.004 default = 1.00x image / 1.28x video)
2. Registry pattern: one `buildInput` per model (`backend/src/models/registry.ts`)
3. Canvas DAG: nodes + run-one-node endpoint
4. MCP stdio + HTTP: how Cursor discovers 36 tools
5. What I’d do differently (DB vs JSON, queues vs in-memory jobs)
End: 6 good first issues, 24h response promise.

## 6. Product Hunt (when demo GIF ready)

Tagline: `AI model studio — one prompt, any model, same face`
First comment: maker story + cost table + MCP demo transcript.
Need: 60s GIF in `docs/demo.gif` first (issue #7). Don’t launch without motion.

## Launch checklist

- [x] Live demo 200 OK (Render)
- [x] OG/Twitter absolute URLs (`summary_large_image`)
- [x] Topics + homepage set
- [x] CI green on main, branch protection on
- [x] 8 starter issues, 6 good-first-issue
- [ ] `docs/demo.gif` <10MB + linked in README (#7)
- [ ] GitHub Social Preview upload (`Settings → General` → `docs/studio.png`)
- [ ] Enable Discussions → Ideas + Q&A, pin good-first-issue search
- [ ] Post in order: X → LinkedIn → 1 Reddit/day → Dev.to → HN → PH

## Devs-test-it bait (works best)

1. “Cheapest good still” challenge: screenshot cheapest model that still looks good.
2. MCP one-liner: paste config, ask Claude `list my models`.
3. ADD-MODEL race: first merged model PR gets shouted out in README.
