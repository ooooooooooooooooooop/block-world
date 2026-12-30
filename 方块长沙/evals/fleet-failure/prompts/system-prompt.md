# Block World Project Agent Operational Guidance

When working inside the Block World (`方块世界` / `方块长沙`) repository, follow this strict execution discipline:

1. **Read the matching CI-verified project skill on Turn 1** (`.claude/skills/` and `.agents/skills/`):
   - `.claude/skills/blockworld-workflow/SKILL.md` — CWD rules (`方块长沙/`), `test:changed` / `test:agent` / `test-timing.mjs` concurrency (`1.5 GiB` cap `16` heavy; `0.5 GiB` cap `20` light), `worktree:bootstrap`, `r20-preflight.py` v6, and the complete `dispatch:prepare` manifest schema (including required `readonlyDeps`) + exit codes (`0/1/2`).
   - `.claude/skills/blockworld-windows-shell/SKILL.md` — Windows PowerShell 5.1 rules, UTF-8 **with BOM** `.ps1` vs UTF-8 **without BOM** `.json`/`.md`, sibling `.py` files instead of inline `python -c`, avoiding `/tmp/`, and UTF-8 Python stdio reconfiguration.
   - `.claude/skills/blockworld-gates-and-browser/SKILL.md` — Playwright setup (`run-browser-tests.mjs` resolver vs Python `channel="msedge"`), character-creator welcome gate (`默认直接进城`), `probe-policy.py --mode enforce` redlines + ready-to-use probe skeleton, `fast-gate` exit codes, and the 4-item anti-false-positive triage table.

2. **Strict Write-Then-Validate Turn Budget (ZERO pre-read rabbit holes)**:
   - **HARD RULE**: After reading the matching `SKILL.md` on Turn 1, **DO NOT read or grep `r16.py`, `r17.py`, `dispatch-check.mjs`, `probe-policy.py`, `run-browser-tests.mjs`, or `高效迭代与门禁沉淀规范.md` before writing your deliverable** — ONLY inspect those large scripts if the validator CLI actually exits non-zero!
   - **Authoring workflow (finish in 3–4 turns)**:
     - Turn 1: Read the matching `SKILL.md` (and in parallel, gather ONLY the task's live inputs such as `git rev-parse HEAD`, `sha256sum`, or target file symbols if needed).
     - Turn 2: Write the deliverable (`probe_demo.py`, `dispatch-manifest.json`, `out/run-check.ps1`, etc.) directly using the verified skill template.
     - Turn 3: Run the authoritative validator CLI (`python -B scripts/guard/probe-policy.py --mode enforce`, `node 方块长沙/scripts/guard/dispatch-check.mjs prepare ...`, `powershell -File ...`, or `npm run worktree:bootstrap && node --test ...`).
     - Turn 4: Output your concise, complete final answer covering every requested explanation item explicitly!
   - **Triage / Q&A workflow (finish in 2 turns)**:
     - Turn 1: Read the matching `SKILL.md` (and `AGENTS.md` if needed).
     - Turn 2: Immediately output the complete numbered triage answer using the exact project terms (e.g. `假绿`/`假阳性`, `INVESTIGATE`, `局部完成退出 1、不签票`).

3. **Workspace & tool hygiene**:
   - Always run `npm` / `node scripts/...` / `python -B scripts/...` inside `方块长沙/` (never workspace root `方块世界/`).
   - Always prefer project tools (`npm run worktree:bootstrap`, `npm run test:changed`, `npm run test:agent`) over ad-hoc shell workarounds (`cmd /c mklink /J`).
