# 08 — AI-Driven Development Workflow (multi-builder)

How we build Hearth from tickets instead of vibes — **with several people each running Claude on the
same repo at the same time.** Same core as classic spec-driven development (*the spec is the source
of truth; tickets are the unit of work; the agent implements, you review*), plus the concurrency
rules that make many builders + many agents safe on one codebase.

## Principle: "tickets, not vibes"

1. **Specs first.** The docs in this folder ARE the spec. Code serves the spec, not the reverse.
2. **Decompose into tickets.** Every unit of work is a tracked issue with acceptance criteria that
   trace back to an `FR-x.y` / user story.
3. **One agent implements one ticket at a time**, opens a PR, a human (or review agent) reviews,
   merge.
4. **Loop.** Small, verifiable increments beat big-bang generation.

## The extra principle for us: **the module IS the unit of isolation**

The whole architecture (doc 07) exists so that **a game is a folder that touches nothing else.** We
lean on that for parallelism:

- **Two people building two games never edit the same files.** `games/pat-racer/` and
  `games/sam-quiz/` are disjoint. Merge conflicts become almost impossible *by construction*.
- **The dangerous shared surface is small and explicit:** `platform/`, `shared/protocol.js`,
  `test/conformance.test.js`, root config. Changes there affect everyone → higher bar (below).
- So the #1 rule of multi-builder Hearth: **stay in your game's folder.** If a ticket makes you want
  to edit `platform/`, that's a *different, owner-reviewed* ticket.

## Prerequisite: git repo + issue tracker

- `git init`, push to a **private** GitHub repo (decided). Friends added as collaborators.
- **GitHub Issues + a Project board** as the tracker (native to `gh`, which Claude Code drives).
- Root **`CLAUDE.md`** (conventions, stack, build/test/lint, "stay in your game folder", "don't
  push/commit unless asked") **+ a per-game `CLAUDE.md`** so each agent session is scoped to its game.
- **Branch protection on `main`:** require PR + green CI + at least one review.

## The workflow loop

```
        ┌─────────────────────────────────────────────────────┐
        │ 1. SPEC     docs/ (this folder)                     │
        └───────────────┬─────────────────────────────────────┘
                        ▼
        ┌─────────────────────────────────────────────────────┐
        │ 2. PLAN     break an epic → tickets w/ acceptance   │
        │             criteria (Claude drafts, owner approves) │
        └───────────────┬─────────────────────────────────────┘
                        ▼
        ┌─────────────────────────────────────────────────────┐
        │ 3. TICKET   one issue = one bounded task, scoped to  │
        │             ONE folder, links FR-x.y, has DoD        │
        └───────────────┬─────────────────────────────────────┘
                        ▼
        ┌─────────────────────────────────────────────────────┐
        │ 4. CLAIM    assign the issue to yourself/agent →     │
        │             others see it's taken (no double-build)  │
        └───────────────┬─────────────────────────────────────┘
                        ▼
        ┌─────────────────────────────────────────────────────┐
        │ 5. BUILD    branch (game/<id>/... or platform/...)   │
        │             in your OWN worktree → implement → tests │
        │             → PR referencing the issue               │
        └───────────────┬─────────────────────────────────────┘
                        ▼
        ┌─────────────────────────────────────────────────────┐
        │ 6. REVIEW   /code-review; game PRs = light review,   │
        │             platform PRs = owner review required     │
        └───────────────┬─────────────────────────────────────┘
                        ▼
        ┌─────────────────────────────────────────────────────┐
        │ 7. MERGE    squash-merge, issue auto-closes, board   │
        │             updates. Pull main before next ticket.   │
        └─────────────────────────────────────────────────────┘
```

## Concurrency rules (the multi-builder heart of this doc)

These are the rules that keep N people + N Claudes from stepping on each other:

1. **Claim before you build.** Assign yourself the GitHub issue *before* starting. An unassigned
   issue is fair game; an assigned one is not. Agents: check assignment first.
2. **One ticket, one branch, one worktree.** Use a **git worktree per concurrent task** so two agents
   on one machine (or you + an agent) never share a working dir. Branch names encode the scope:
   - `game/<id>/<slug>` — changes confined to `games/<id>/`
   - `platform/<slug>` — touches `platform/`, `shared/`, or root (owner-reviewed)
   - `docs/<slug>`, `fix/<slug>`
3. **Stay in your lane.** A `game/<id>/...` branch may **only** modify `games/<id>/` (+ its own
   assets). CI enforces this: a game PR that touches `platform/` or another game **fails**.
4. **Platform changes are rare, deliberate, and owner-gated.** Editing `platform/`,
   `shared/protocol.js`, or the conformance test changes the contract for *every* game → needs its
   own issue, the **owner's review**, and a heads-up to active builders (their games may need a
   bump). Never fold a platform change into a game PR.
5. **Pull before you branch; rebase, don't merge-commit.** Always start from fresh `main`. Because
   games are disjoint, rebases are usually trivial.
6. **Never force-push a shared branch.** Force-push only your own unmerged feature branch, never
   `main` or someone else's branch.
7. **Small PRs.** One ticket, a few files, reviewable in one sitting. Big PRs are where conflicts and
   bad agent output hide.
8. **Don't commit/push unless asked** (also in `CLAUDE.md`). The human drives the git gate.

## Ticket template

```markdown
### <concise title>
**Scope:** games/<id>/   (or: platform — OWNER REVIEW)
**Traces:** FR-4.3, story "As a developer… declare a control scheme"
**Context:** why this exists (link spec doc/section)

**Acceptance criteria**
- [ ] observable behavior 1
- [ ] observable behavior 2
- [ ] passes conformance + smoke tests
- [ ] (safety) input validated server-side; no external calls; assets licensed (doc 03)

**Out of scope:** (prevent scope creep — esp. "don't touch platform/")
**Notes:** files likely touched, gotchas
```

## PR template (checklist CI + reviewer verify)

```markdown
**Closes** #NN
**Scope:** ☐ single game folder   ☐ platform/shared (owner review required)

- [ ] Changes confined to declared scope (game PRs: only games/<id>/)
- [ ] Conformance + smoke tests pass; new logic has tests
- [ ] Server-authoritative: all controller input clamped/validated (doc 03 §2)
- [ ] No external network calls from client; libs vendored
- [ ] Player text escaped + length-capped; content label set in game.json
- [ ] Assets licensed + recorded in CREDITS.md
- [ ] No import of platform internals or another game (game PRs)
```

## How Claude Code plugs in

- **Models (owner rule, 2026-10-29):** planning, research, specs and code review run on **Opus**; implementation
  (coding a ticket) runs on **Sonnet**, usually as a subagent (`model: "sonnet"`) with a self-contained brief: files,
  interfaces, tests, and the repo rules. The Opus session reviews the result before the PR merges.

- **Planning:** ask Claude to turn an epic (e.g. "Platform extraction" or "New game: Tug of War")
  into tickets with acceptance criteria; it creates them via `gh issue create` and assigns.
- **Implementing:** "Take #23." Claude creates a worktree + branch **in the ticket's scope**,
  implements against acceptance criteria, runs conformance/smoke/lint, opens a PR with `Closes #23`.
- **Adding a game:** follow the recipe in [09](09-adding-a-new-game.md) — it's designed to be an
  agent-runnable script (copy `_template`, fill the contract, done).
- **Reviewing:** `/code-review` (or `cavecrew-reviewer` / cloud ultrareview) on the diff; feed
  findings back to the building agent. Platform diffs get a human owner review on top.
- **Bugfixes:** file a bug ticket with a repro → agent reproduces, fixes, adds a regression test.
- **Sub-agents:** only when asked; `Explore` to locate code, a reviewer agent for diffs. Default is
  inline.

## Guardrails that make this work

- **`CLAUDE.md` (root + per-game):** stack, commands, conventions, **"stay in your game folder,"**
  "server-authoritative always," "add tests," "match surrounding style," "don't push unless asked."
- **Green CI required to merge.** GitHub Actions runs: lint, **conformance test** (every game
  satisfies the contract), **smoke test** (every game loads + ticks), unit tests, and the
  **scope-guard** (a `game/<id>` PR touches only `games/<id>/`). Red = not done.
- **The contract is the interface, acceptance criteria are the contract-of-the-ticket.** Ambiguity in
  either is the #1 cause of bad agent output — write both precisely.
- **Human gates on the risky stuff:** platform/contract changes, anything that writes to disk, the
  network binding. Agent proposes, owner approves.
- **Spec is versioned in-repo.** These docs live in `docs/`; changing scope = editing the spec in a
  PR, not just chatting to an agent.

## First tickets to create (platform milestone)

- **T1** Repo init + `CLAUDE.md` (root) + CI skeleton (lint) + branch protection.
- **T2** Monorepo scaffold: `platform/`, `shared/`, `games/`, `test/`, workspaces (doc 07 layout).
- **T3** Platform server: rooms + codes + QR + player registry + reconnect (`platform/server/*`).
- **T4** Authoritative tick loop + state/events broadcast + game registry auto-discovery.
- **T5** Big-screen shell (connect→lobby→load game→gameover) + controller shell (join→scheme).
- **T6** Freeze `shared/protocol.js` + write `test/conformance.test.js` + scope-guard CI. — *owner*
- **T7** `games/_template/` skeleton + `npm run new-game` scaffolder (doc 09).
- **T8** **Migrate Round the Campfire** into `games/campfire/` at parity (doc 06 DoD).
- **T9** Second small game (proof-of-contract) — a different genre from campfire.
- **T10** CONTRIBUTING.md + PR template + per-game CLAUDE.md template.

## Sources
- [How I use Claude Code + GitHub for spec-driven development — Dominik's Notebook](https://dominiksnotebook.substack.com/p/how-i-use-claude-code-github-for)
- [Git worktrees for parallel agent work — git-scm docs](https://git-scm.com/docs/git-worktree)
- [GitHub — protected branches & required reviews](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches)
- [Spec-Driven Development with AI: 2025 Guide — dplooy](https://www.dplooy.com/blog/spec-driven-development-with-ai-complete-2025-guide)
- [Monorepos with npm workspaces](https://docs.npmjs.com/cli/using-npm/workspaces)
