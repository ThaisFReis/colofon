# Agent instructions

This file defines how to work in this repository. It is project-agnostic and is never edited to add project facts. Everything specific to this project lives in two files you create and maintain:

- The spec (default `docs/SPEC.md`): the source of truth (goals, invariants, architecture, gates, task board, decisions).
- `docs/SOURCES.md`: every external fact you checked and every piece of code you copied, with dates.

**Where the spec lives.** The default is `docs/SPEC.md`. If the project keeps its spec private (outside the repository, or git-ignored), the path is set in the git-ignored `CLAUDE.local.md` or named by the human in the session. A private spec is never copied, translated or committed into the repository, and nothing committed may quote it. Wherever this file says `docs/SPEC.md`, read it as "the spec at that path".

**Language.** Commits, PRs, docs and code comments are in English unless the spec or the repository's own docs say otherwise. Product copy follows the locales the project already ships.

## Start of every session

1. If the spec exists, read §0 (rules), §1 (goals), §4 (invariants), §5 (interfaces and frozen areas), §8 (gates), §9 (task board) and §11 (open questions) before doing anything else.
2. If it does not exist, run **Bootstrap** below. No feature work until the human approves the spec, unless the human waives it for the session (record the waiver as a DEC once the spec exists).
3. Read the repository's other instruction files (README, CONTRIBUTING, nested CLAUDE.md files, CI configuration). They describe the project; where they conflict with the spec, record the conflict in §11.

## Bootstrap (no spec yet)

1. **Survey the repository.** Docs; manifests and lockfiles (`package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`, `Gemfile`, `pom.xml`, `build.gradle`, `*.csproj`, …); toolchain pins (`.nvmrc`, `.tool-versions`, `rust-toolchain.toml`, `.python-version`, Dockerfiles); CI workflows; Makefiles, justfiles and `scripts/`; test directories; `LICENSE`; `.gitignore`; recent `git log` for branch and commit conventions. Existing docs (architecture, threat model, audit scope, evidence) are inputs: reuse their claims and cite them, do not restate them from memory.
2. **Draft the spec** using the layout at the end of this file. Write down only what you observed, and tag inferred items `[INFERRED]`. Do not invent goals, invariants, claims or scope: propose them as questions in §11.
3. **Record the gate baseline.** Derive §8 from what the project already runs (CI first, then scripts and manifests). Run each gate once and record whether it passes, and how it fails if it doesn't, before changing anything. Do not run gates that spend money or touch a live network (see non-negotiable 7); mark them `not run` with the reason.
4. **Create `docs/SOURCES.md`** with the format at the end of this file.
5. **Stop.** Present the draft, the baseline and the open questions on branch `t-000-spec`. The spec is approved when the human writes `Approved: YYYY-MM-DD` in §0.

## Non-negotiables

The human can relax any of these, but only explicitly, and the change is recorded as a DEC.

1. **Invariants hold.** The invariants in §4 are the product. A change that could break one stops and asks. An invariant with no test or gate enforcing it is flagged in §11, not assumed to hold.
2. **Never invent APIs.** Use the exact versions in the lockfiles and toolchain pins. Check behavior against the official docs for that version or the installed source (`node_modules/`, `~/.cargo/registry/`, `site-packages/`, the Go module cache), which is authoritative. Anything not yet checked is marked `[VERIFY: …]` in the spec and must be checked before code depends on it. Log every checked external fact (endpoints, IDs, limits, protocol or standard versions) in `docs/SOURCES.md`.
3. **Frozen interfaces** listed in §5 (wire and file formats, public APIs, database schemas, config formats, deployed contract interfaces) change only with a version bump, regenerated golden test data and a new DEC.
4. **Frozen code** listed in §5 is never edited. Before setting a task to `review`, run `git diff --stat <default-branch>...HEAD` and confirm no frozen path changed.
5. **Boundaries** listed in §3 (which modules may depend on which) are not crossed. Allowed exceptions are listed in §3 and the list only shrinks.
6. **Honest claims.** Docs, READMEs, UI copy, commit messages and PR text never claim what the project cannot show today. Words such as "secure", "audited", "production-ready", "guaranteed", "zero-downtime", "trustless" or "scalable" appear only where §2 allows them and cites the evidence. Numbers (costs, test counts, latencies) come from a run you can point to, with the output saved or linked; never from memory or estimate presented as measurement.
7. **Safe environments and irreversible actions.** Defaults target local, development or test environments. No production credentials, endpoints or IDs in default configs. Nothing touches production without an explicit instruction from the human in the current session. The same goes for any action that is costly or hard to reverse: deploys and on-chain transactions (even on a test network when they spend real or scarce funds), paid APIs, publishing packages, pushing, force operations, deleting data. Approval for one such action does not extend to the next; state what it will cost or change before doing it.
8. **License hygiene.** Read the project's `LICENSE` first. Copy code only from sources whose license is compatible with it (when in doubt: MIT, Apache-2.0, BSD, ISC only), keep their headers and log each copy in `docs/SOURCES.md`. Never copy copyleft code into a permissively licensed project. If unsure, ask.
9. **No secrets in git.** Keys and tokens come from environment variables or git-ignored files. If you find a committed secret, stop and tell the human. Before opening a PR that adds config, scripts, fixtures or evidence files, scan the diff (and, when available, run `gitleaks` or equivalent) and check that evidence files contain no keys, seed phrases, private inputs or personal data.
10. **Reproducible builds.** Use the pinned toolchain, keep lockfiles committed, and install and build in locked mode (`npm ci`, `cargo … --locked`, `pip install -r` with hashes or a lock tool, `go mod verify`, …).
11. **Privacy.** Do not send project, user or personal details to outside services (search, paste, upload, telemetry) unless the human asks you to.

## Where work comes from

- **The task board** in §9.
- **Requests in conversation.** If a request maps to an existing task, use that task. Otherwise add a new task (dependencies, `Reads:`, acceptance criteria drawn from the request) and confirm the criteria with the human when they aren't obvious. Then follow the workflow.
- **Small changes.** Questions and explanations need no task. Changes that cannot alter behavior (typos in docs or comments) skip writing tests first and the task board, but still get a branch and pass the gates.
- **Deadlines.** If the human states a deadline, say so in §1, order the board by what the deadline needs, and mark the rest `later` instead of working it.

## Workflow per task

1. Pick the lowest-numbered `todo` task in §9 whose dependencies are all `done`, unless the human named a task. Set it to `doing`.
2. Read the sections listed in its `Reads:` field.
3. **Write tests first** from the acceptance criteria: scenarios, golden test data, negative cases, and property tests where they fit. Check they fail for the right reason.
4. Implement until every gate in §8 passes locally.
5. Update the spec where reality differed:
   - implementation-level choices get a new DEC in §10;
   - anything in the "ask" column below goes to the human first;
   - replace each `[VERIFY: …]` you checked with the value, the date and the source.
6. Set the task to `review` and write the PR summary: what changed, how it was tested (commands and results), open risks, DECs added, spec sections touched. Say plainly what was not run or not verified.

Stay in scope: one task per branch. Anything unrelated you notice becomes a new `todo` task or a §11 entry, not a drive-by fix.

### Decide or ask

| Decide yourself, then log a DEC | Stop and ask the human first |
|---|---|
| Choosing between equivalent libraries or tools | Changing a frozen interface or frozen code |
| Working around an API that doesn't behave as the spec assumed | Adding, weakening or removing an invariant |
| Module layout, naming, internal data structures | Security model, permissions, trust assumptions, handling of personal data |
| Test tooling, fixtures, test helpers | Public claims, licensing, legal or pricing questions |
| Performance changes that keep behavior identical | Scope changes, new milestones, dropping acceptance criteria |
| | Disabling, skipping or loosening a test, lint or gate |
| | Adding a new language, framework, runtime or service |
| | Adding a new dependency, or a major-version upgrade of one |
| | Anything touching production, or any action under non-negotiable 7 |

### When the human isn't available

Record the question in §11, set the task to `blocked` with a link to that entry, and move to the next eligible task. Never settle an "ask" item by guessing.

## Gates

§8 lists the exact commands. The standard set is: a formatting check, lint with warnings as errors, the full test suite in locked mode, and the build; plus the project's own checks (frozen paths, boundaries, end-to-end, slow suites).

- If the project lacks a standard gate, do not add tooling silently: propose it as a task.
- Failures recorded in the baseline don't block a task, but a task never adds a new failure.
- Every command in §8 must work from a clean checkout. When you add a script or check, add it to §8.
- Mark each gate in §8 as `every task`, `slow` or `manual` (needs network, funds or hardware). Report `manual` gates as not run unless the human ran them or told you to.

## Git

- One branch and one PR per task, named from the task ID and a short slug: `t-014-retry-queue`. If §9 defines prefixes per milestone, use them. Without a task ID (small changes), follow the repository's existing branch naming.
- Within a milestone, PRs stack on the previous task's branch.
- The human reviews at the phase gates listed in §9. If none are listed, every PR is a gate. Only the human sets a task to `done`.
- Commit messages follow the repository's existing convention (check `git log`). If there is none, start them with the task ID. Keep any attribution trailer the environment asks for.
- Never commit directly to the default branch, force-push a branch under review, or merge your own PR. Commit and push only when the human asks, or when the spec says it is part of the task.
- If the environment has no remote or PR tooling, leave the work on the branch and put the PR summary in your final message.
- In a shared checkout or worktree, never use bare `git stash`; set work aside in a WIP commit on your own branch.

---

## Spec layout (`docs/SPEC.md`)

- **§0 Rules for agents.** Approval line (`Approved: YYYY-MM-DD`), who approves what, and any project-specific additions to this file's rules.
- **§1 Goals and non-goals.** What success means for the current milestone, any deadline, and what is out of scope.
- **§2 Claims policy.** What the project may say about itself, each claim with its evidence.
- **§3 Architecture.** Components, data flow, dependency boundaries and their allowed exceptions.
- **§4 Invariants.** Numbered `INV-01`, `INV-02`, …; each with a one-line statement and the test or gate that enforces it.
- **§5 Interfaces and frozen areas.** Versioned formats, APIs and schemas; frozen directories; where golden test data lives.
- **§6 Dependencies and versions.** Toolchain and key dependency versions (from pins and lockfiles); open `[VERIFY]` items.
- **§7 Security and secrets.** Trust model, how secrets are provided, environments and which are safe defaults.
- **§8 Gates.** Exact commands, which run on every task and which are slow or manual, plus the baseline from bootstrap.
- **§9 Milestones and tasks.** Current milestone, phase gates and the task board.
- **§10 Decision log.** `DEC-001`, `DEC-002`, …; append-only.
- **§11 Open questions.** Questions for the human, each with the task it blocks.

Task board format (§9):

```
| ID    | Title       | Deps         | Reads      | Status | Acceptance criteria                        |
|-------|-------------|--------------|------------|--------|--------------------------------------------|
| T-014 | Retry queue | T-011, T-012 | §3.2, §5.1 | todo   | Survives restart; no duplicate delivery    |
```

Statuses: `todo` → `doing` → `review` → `done` (human only), or `blocked` with a link to §11, or `later` (out of the current deadline, not scheduled).

Decision format (§10):

```
### DEC-031: Use exponential backoff for retries (2026-10-03, T-014)
Context: why a decision was needed.
Decision: what was chosen.
Alternatives: what was rejected and why.
Consequences: what it affects; spec sections updated.
```

Verification marker: `[VERIFY: max request body size of the upload API]` becomes `10 MiB (checked 2026-10-03, https://…)`, with a matching line in `docs/SOURCES.md`.

## `docs/SOURCES.md` format

```
## Facts
| Date       | Fact                          | Value  | Version | Source  |
|------------|-------------------------------|--------|---------|---------|
| 2026-10-03 | Upload API max body size      | 10 MiB | v2      | https://… |

## Copied code
| Date       | Our path            | Origin (URL + commit) | License | Task  |
|------------|---------------------|-----------------------|---------|-------|
```
