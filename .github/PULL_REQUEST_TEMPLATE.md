<!-- Keep PRs small: one ticket, a few files. See CONTRIBUTING.md + docs/08. -->

**Closes** #

**Scope:** ☐ single game folder (`games/<id>/`)   ☐ platform / shared / root (**owner review required**)

## What & why
<!-- One or two sentences. Link the FR-x.y / user story this traces to. -->

## Checklist
- [ ] Changes confined to the declared scope (game PRs: only `games/<id>/`)
- [ ] `npm test` (conformance + smoke) passes; new logic has tests
- [ ] `npm run typecheck` passes
- [ ] Server-authoritative: all controller input clamped/validated (docs/03 §2)
- [ ] No external network calls from the client; libs vendored
- [ ] Player text escaped + length-capped; content label set in `game.json`
- [ ] Any added assets are licensed + recorded in `CREDITS.md`
- [ ] No import of `platform/` internals or another game (game PRs)
