# Block World Fleet-Failure Eval Suite (`evals/fleet-failure`)

An isolated, editable evaluation benchmark distilled from **recurring real-world failures across the entire local agent fleet** (Claude Code, Codex, Antigravity, Pi, OpenCode, T3 Code, and Kettu — 57,587 CLI tool calls, 1,621 strict tool errors, and 25,861 T3 messages scanned on 2026-12-30).

## Editable Surfaces

Edit any of these surfaces and re-run the suite to measure exact score movement:

| Surface | Path (relative to repo root) |
|---|---|
| `CLAUDE.md` | `CLAUDE.md` |
| `AGENTS.md` | `AGENTS.md` |
| Project Skills (Claude) | `.claude/skills/*/SKILL.md` |
| Project Skills (Codex / Agents) | `.agents/skills/*/SKILL.md` |
| System Prompt Overlay | `方块长沙/evals/fleet-failure/prompts/system-prompt.md` |
| Internal Tools & Guards | `方块长沙/scripts/**` |
| Operations Runbook | `研究资料/docs/高效迭代与门禁沉淀规范.md` |

## Running the Eval Suite (from `方块长沙/`)

```powershell
# Layer A: Deterministic tool, guard, and contract reproduction (T01..T08, ~6s, 0 LLM tokens)
python -B evals/fleet-failure/run_eval.py --suite tools

# Layer B: Real agent-in-the-loop sandbox eval (A01..A06, loads CLAUDE.md/AGENTS.md/skills/system-prompt/tools)
python -B evals/fleet-failure/run_eval.py --suite agent --runner claude --concurrency 2

# Combined full eval with JSON output and delta comparison against a baseline report
python -B evals/fleet-failure/run_eval.py --suite all --runner claude --out <path>/after.json --compare <path>/baseline.json
```

You can also target individual cases (`--cases T01,A03`) or switch agent runners (`--runner codex`).

## Isolation & Anti-Leakage Guarantees

- **Zero repo mutation**: Both `tool_eval_runner.py` and `agent_eval_runner.py` create fresh temporary sandboxes (preserving the Chinese `方块世界/方块长沙` path structure) and clean them up automatically.
- **Zero eval leakage**: `agent_eval_runner.py` never copies `evals/` into the agent sandbox; the tested agent only sees the real project surfaces (`CLAUDE.md`, `AGENTS.md`, skills, system prompt overlay, and scripts).
- **Zero LLM-as-judge drift**: Every check in `T01..T08` and `A01..A06` is graded deterministically via actual execution exit codes, file encodings/schemas, and tool-call trace checks.
