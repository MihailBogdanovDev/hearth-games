---
name: Ticket
about: A bounded unit of work scoped to one folder, tracing to an FR / user story
title: ""
labels: ""
assignees: ""
---

**Scope:** games/<id>/   <!-- or: platform — OWNER REVIEW -->
**Traces:** FR-x.y, story "As a … I want …"
**Context:** why this exists (link the spec doc/section)

**Acceptance criteria**
- [ ] observable behavior 1
- [ ] observable behavior 2
- [ ] passes conformance + smoke tests (`npm test`) and typecheck
- [ ] (safety) input validated server-side; no external calls; assets licensed (docs/03)

**Out of scope:** <!-- prevent creep — esp. "don't touch platform/" -->
**Notes:** files likely touched, gotchas
