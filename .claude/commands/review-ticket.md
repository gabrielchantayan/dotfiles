---
description: Pull the branch for a Linear ticket and verify the implementation meets the ticket's requirements
argument-hint: <linear-ticket-id-or-url>
allowed-tools: Bash(git:*), Bash(gh:*), Bash(ls:*), Bash(cd:*), Bash(npm:*), Bash(pnpm:*), Bash(yarn:*), Bash(cargo:*), Bash(pytest:*), Bash(go:*), Bash(make:*), Skill(superpowers:using-git-worktrees), Skill(superpowers:verification-before-completion), Skill(superpowers:systematic-debugging), mcp__claude_ai_Linear__get_issue, mcp__claude_ai_Linear__list_comments, mcp__claude_ai_Linear__save_comment, Read, Glob, Grep
model: opus
---

## Context

- Ticket: $ARGUMENTS
- Current repo root: !`git rev-parse --show-toplevel 2>/dev/null || echo "NOT_A_REPO"`
- Current branch: !`git branch --show-current 2>/dev/null`
- Default branch: !`git symbolic-ref refs/remotes/origin/HEAD 2>/dev/null | sed 's@^refs/remotes/origin/@@' || echo "main"`
- Working tree status: !`git status --short 2>/dev/null | head -20`
- Existing worktrees: !`git worktree list 2>/dev/null`

## Task

Review an existing implementation of a Linear ticket. Pull the branch into an isolated worktree, verify it meets the ticket's requirements, and report findings. **Do not modify the branch or push anything.**

### Step 1: Fetch the ticket

1. Parse `$ARGUMENTS` to extract the Linear issue identifier. Accept raw IDs (`ENG-123`), URLs (`https://linear.app/.../issue/ENG-123/...`), or branch-style slugs.
2. Call `mcp__claude_ai_Linear__get_issue` to load the full ticket: title, description, state, acceptance criteria, labels, priority, and `branchName`.
3. Call `mcp__claude_ai_Linear__list_comments` to see additional context, clarifications, or scope changes discussed after the ticket was written.
4. Extract the **acceptance criteria** explicitly. If the ticket has no clear acceptance criteria, derive a checklist from the description and **flag this in the final report** — vague tickets make verification subjective.

### Step 2: Locate the branch

1. Prefer Linear's `branchName` field. Otherwise, search for branches containing the ticket ID:
   ```bash
   git fetch origin --prune
   git branch -a | grep -i "<ticket-id>"
   ```
2. If multiple branches match, ask Spingle which one to review and **stop**.
3. If no branch exists locally or on origin, **stop** and report — there is nothing to review.

### Step 3: Pull the branch into a worktree

Use the `superpowers:using-git-worktrees` skill so the review never disturbs Spingle's current working state. Verify the worktree directory is gitignored.

```bash
git worktree add <worktree-path> <branch-name>
cd <worktree-path>
git pull --ff-only origin <branch-name>
```

If the branch is behind origin and `--ff-only` fails, report the divergence and **stop** — do not rebase or merge during a review.

### Step 4: Survey the changes

From inside the worktree:

1. `git log --oneline <default-branch>..HEAD` — list commits added on this branch.
2. `git diff --stat <default-branch>..HEAD` — see which files changed and rough scope.
3. `git diff <default-branch>..HEAD` — read the full diff.

Build a mental model of what the branch is doing before checking it against the ticket.

### Step 5: Run the verification suite

Use `superpowers:verification-before-completion`. Run whatever the project uses:

- Tests (full suite, not just changed files)
- Lint
- Typecheck
- Build

Capture pass/fail and any warnings. If something fails, do **not** try to fix it — that's the implementer's job. Note it for the report.

### Step 6: Verify each acceptance criterion

For each criterion from Step 1, locate the code that implements it and confirm:

- The behavior matches what the ticket asked for (not just "code that mentions the feature")
- Edge cases mentioned in the ticket are handled
- For UI changes: actually open the feature in a browser if you can. If you can't, say so explicitly — do not infer correctness from code alone.
- For data/migration changes: check that the migration is reversible or that irreversibility is intentional and documented.

If something is ambiguous, switch to `superpowers:systematic-debugging` to trace the actual behavior rather than guessing from the diff.

Mark each criterion: ✅ met, ⚠️ partial/concerns, ❌ not met, ❓ couldn't verify (and why).

### Step 7: Look for the things tickets don't say

Beyond the explicit acceptance criteria, scan for:

- **Suppressed errors:** `try/except: pass`, swallowed promises, ignored return codes, `// @ts-ignore`, `# noqa` without explanation
- **Scope creep:** unrelated refactors mixed into the diff
- **Missing tests:** new behavior without test coverage
- **Hardcoded values** that should be config
- **Secrets / credentials** accidentally committed
- **TODO/FIXME** comments added in this branch
- **Dependency changes** — new packages, version bumps, lockfile churn

These don't necessarily fail the review, but they belong in the report.

### Step 8: Tear down the worktree

1. `cd` back to the original repo root (captured in Context).
2. Confirm the worktree has no uncommitted or untracked changes: `git -C <worktree-path> status --short`. If something is there (you shouldn't have created anything), **stop** and surface it.
3. Remove the worktree: `git worktree remove <worktree-path>`.
4. Do **not** delete the local or remote branch.
5. Run `git worktree list` to confirm cleanup.

### Step 9: Final report

Deliver to Spingle, in this shape:

- **Ticket:** ID, title, current Linear state
- **Branch:** name, head SHA, commits ahead of default branch
- **Build health:** tests / lint / typecheck — pass/fail with specifics
- **Acceptance criteria checklist:** each criterion with ✅ / ⚠️ / ❌ / ❓ and a one-line note
- **Concerns:** anything from Step 7 worth flagging
- **Verdict:** one of
  - **Ready to ship** — all criteria met, build clean, no concerns
  - **Ready with notes** — criteria met but minor concerns to address before/after merge
  - **Needs work** — one or more criteria unmet or build broken; list specifics
- **Suggested next step:** typically `/pr` if ready, otherwise specific changes the implementer should make

### Step 10 (optional): Post review summary to Linear

If Spingle confirms, post a condensed version of the report to the ticket via `mcp__claude_ai_Linear__save_comment`. Default to **not** posting — review notes are often for Spingle's eyes first.

## Rules

- **Never** modify the branch under review. No commits, no rebases, no force-pushes, no `git reset`.
- **Never** "fix" failures you find — report them. The implementer fixes their own work.
- **Never** delete branches (local or remote) as part of review cleanup.
- **Never** skip the worktree teardown unless a step failed irrecoverably (in which case leave it intact and report).
- **Never** infer UI correctness from code alone — if you can't actually run it, say so.
- **Never** include AI attribution in any Linear comment you post.
- If acceptance criteria are missing or vague, say so loudly in the report — do not paper over ambiguity with a confident-sounding verdict.
