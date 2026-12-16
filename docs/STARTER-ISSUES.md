# Starter issues — copy-paste into GitHub

> Owner: patilakshay111 / Repo: Modeldeck-Ai-Influencer
> Labels to create first: `good first issue`, `help wanted`, `bug`, `enhancement`, `frontend`, `backend`, `models`, `documentation`, `a11y`, `tests`
> After creating, pin the `good first issue` list in README + Discussions.

---

## 1. Contributors footer + README wall
**Labels:** `good first issue`, `frontend`
**Title:** `feat(frontend): contributors footer + README wall`

**Body:**
Only @patilakshay111 is credited now (TopBar GitHubIcon links to personal profile).
- Add `Contributors` footer strip on Landing (link to `https://github.com/patilakshay111/Modeldeck-Ai-Influencer/graphs/contributors`)
- Add `## Contributors` to README with avatar wall (manual table for now, no bot needed)
- Files: `frontend/src/pages/Landing.tsx`, `README.md`
- Accept: footer renders on desktop+mobile, README shows at least owner row.

## 2. In-app help: empty states + shortcuts modal
**Labels:** `good first issue`, `frontend`
**Title:** `feat(studio): empty states + keyboard shortcuts help`

**Body:**
No helper UI exists. New users land on empty Studio/Library/Canvas/Agent.
- Add empty-state copy + CTA for Library, Templates, Canvas, Agent chats
- Add `?` shortcuts modal (`/` focus prompt bar, `Esc` close) in Studio
- Files: `frontend/src/pages/Studio.tsx`, `frontend/src/pages/AgentPage.tsx`, `frontend/src/components/CanvasEditor.tsx`
- Accept: screenshots of each empty state in PR.

## 3. Templates search / filter / sort
**Labels:** `good first issue`, `frontend`
**Title:** `feat(templates): filter 44 characters by style + sort`

**Body:**
`TemplatesPage.tsx` only has name search.
- Add chips: style / gender / vibe (derive from `backend/data/character-templates.json`)
- Add sort: A-Z / newest
- Keep it client-side, no API change.
- Accept: works with 44 items, no layout shift on mobile.

## 4. Model picker: favorites + cost badge
**Labels:** `good first issue`, `frontend`
**Title:** `feat(studio): favorite models + provider cost badge`

**Body:**
50 models in `backend/src/models/registry.ts`, hard to pick cheapest.
- Star/favorite models (localStorage), show `~$X / Y credits` badge from existing registry price fields
- Files: `frontend/src/pages/Studio.tsx`
- Accept: favorites persist on reload.

## 5. Docs: 60-sec demo GIF + troubleshooting FAQ
**Labels:** `good first issue`, `documentation`
**Title:** `docs: demo GIF + troubleshooting FAQ for Render + local`

**Body:**
`docs/` has pngs but no motion demo. `DEPLOY.md` has no FAQ.
- Record 60s: Landing → Studio generate → Templates claim → Canvas link
- Add `Troubleshooting` to DEPLOY.md: ports 8787/5173 busy, FAL_KEY missing (`503 provider_unavailable`), Render free-tier sleep/data reset
- Accept: GIF <10MB in `docs/demo.gif` + linked in README.

## 6. a11y pass: alt, labels, 360px + keyboard Canvas
**Labels:** `good first issue`, `a11y`, `frontend`
**Title:** `fix(a11y): alt text, aria-labels, mobile 360px pass`

**Body:**
- All generation images need `alt`, all icon-buttons need `aria-label`
- Check Landing/Studio/Canvas at 360px, fix overflow
- Canvas nodes reachable by Tab + Enter to link
- Accept: `npm run build` passes, before/after screenshots.

## 7. ADD-MODEL template (repeatable x5)
**Labels:** `good first issue`, `backend`, `models`
**Title:** `feat(models): add <UPSTREAM_ID>`

**Body:**
Follow README `Adding a model`:
1. Add entry to `MODELS` in `backend/src/models/registry.ts` (provider, upstream id, USD price, `buildInput`)
2. `cd backend && npm run typecheck`
3. `node scripts/smoke.mjs`
4. Regen: `node --import tsx scripts/generate-model-docs.mjs ../docs/MODEL-REGISTRY.md`
Candidates: flux-2-dev, sdxl-lightning, luma-dream-machine, veo3-fast, esclareal upscale.
One PR per model.

## 8. Legal placeholders → real copy
**Labels:** `help wanted`, `documentation`, `frontend`
**Title:** `docs(legal): replace LegalPage placeholders with real Terms + Privacy`

**Body:**
`frontend/src/pages/LegalPage.tsx` header says “placeholders with the structure filled”.
- Draft real non-commercial Terms + Privacy matching LICENSE (CC BY-NC 4.0), Render hosting, fal.ai/OpenAI passthrough, `backend/data/` storage.
- Note: template portraits are AI-generated, not real people.
- Accept: review by @patilakshay111 before merge.

---

### After raising:
1. `Settings → General → Social preview` upload `docs/studio.png`
2. `About → Topics`: `ai-influencer fal-ai openai mcp react fastify`
3. Enable Discussions, pin `good first issue` search
4. Create `v0.1.0` Release
