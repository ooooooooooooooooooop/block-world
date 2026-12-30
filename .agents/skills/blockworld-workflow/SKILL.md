---
name: blockworld-workflow
description: Use when running tests, builds, worktree setup, read-only preflight audits, or authoring dispatch:prepare manifests inside Block World (方块世界 / 方块长沙).
---

# Block World 工程工作流与命令速查

## 1. 工作目录硬规则（绝不犯 ENOENT / 双重前缀错）
- **所有 `npm`、`node scripts/...`、`python -B scripts/...` 命令必须在 `方块长沙/` 下执行**（工作区根目录 `方块世界/` 没有 `package.json`）。
- 一旦当前 cwd 已在 `方块长沙/` 内，源码/测试路径直接写 `src/...`、`tests/...`、`scripts/...`，**不要重复加 `方块长沙/` 前缀**。
- `git` 操作可在根目录 `方块世界/` 执行；若在 `方块长沙/` 下遇到 `fatal: ambiguous argument 'HEAD'` 或 `repo-guard` 输出 `checked=0`，说明存在嵌套空 `.git`（见 `blockworld-gates-and-browser` 排障表）。

## 2. 单测档位、低 Token 输出与动态并发公式（`scripts/test-timing.mjs`）
在 `方块长沙/` 下运行（完整参数见 `node scripts/test-timing.mjs --help`）：
- **增量受影响测试**：`npm run test:changed`（`node scripts/test-timing.mjs changed`，可加 `-- --base=<ref>` 或 `-- --dry-run`）
- **低 Token 紧凑全量测试**：`npm run test:agent`（`node scripts/test-timing.mjs all --compact`，点状输出 + 单行 `[compact] PASS/FAIL` 汇总，大幅节省上下文 token）
- **全量 / 轻档 / 重档**：`npm test`（`all`）、`npm run test:fast`、`npm run test:slow`
- **动态并发公式**（`computeConcurrency`）：
  - 重档（`all` / `slow` / `timing`）：**`1.5 GiB / 槽`，上限 `16`**
  - 轻档（`fast` / `changed`）：**`0.5 GiB / 槽`，上限 `20`**
  - `memorySlots = Math.floor(freemem() / bytesPerSlot) - 1`，`Math.max(1, Math.min(cpus - 1, memorySlots, cap))`；可用环境变量 `TEST_CONCURRENCY=<n>` 覆写。

## 3. 隔离 Worktree 依赖准备（禁用脆弱的中文 `cmd /c mklink /J`）
新切出的隔离 worktree 默认没有 `方块长沙/node_modules`（直接跑测试会报 `ERR_MODULE_NOT_FOUND: Cannot find package 'three'`）。
- **标准一键命令**（CJK 路径安全，使用 Node 原生 `fs.symlinkSync(..., 'junction')`）：
  ```powershell
  cd 方块长沙
  npm run worktree:bootstrap
  ```
- 若主仓 `node_modules` 路径由环境变量 `MAIN_REPO_NODE_MODULES` 指定，或需显式传参：
  ```powershell
  node scripts/ops/worktree-bootstrap.mjs --target 方块长沙 --source "$env:MAIN_REPO_NODE_MODULES"
  ```
- `worktree-bootstrap.mjs` 会自动读取 `MAIN_REPO_NODE_MODULES` 或 `git worktree list` 找到主仓 `node_modules` 并创建 junction，找不到时才回退 `npm ci`。

## 4. 只读预检与机群失败评测
- **8 合 1 只读预检（v6）**：`cd 方块长沙 && python -B scripts/ops/r20-preflight.py --repo ..`（并行运行 health / assets / tests / verify-patches / economy-ui / deadwires / i18n-a11y / perf-static + `git_and_build_info`；退出 `0` PASS/WARN，`1` 硬红线失败，`2` 参数/环境错误）。
- **机群失败回归评测**：`cd 方块长沙 && npm run eval:fleet:tools`（确定性工具集）或 `npm run eval:fleet`。

## 5. `dispatch:prepare` 派工单精确 Schema 与退出码（一次通过，零试错）
> **快速执行提示**：本节 schema 已与 `scripts/guard/dispatch-check.mjs` 完整对齐且由单测守护。构造单据时**无需通读 1,462 行的 `dispatch-check.mjs`**，直接用一次 Bash 命令采集 `git rev-parse HEAD`、证据文件 SHA-256 与目标符号名，写入 JSON 后立即执行 `prepare` 校验即可。

运行：`node scripts/guard/dispatch-check.mjs prepare --manifest <单据.json> --receipt-out <回执.json>`（在 `方块长沙/` 或传相对路径）。

**必填字段清单（UTF-8 无 BOM JSON）**：
```json
{
  "taskId": "short-unique-id",
  "baselineHead": "<git rev-parse HEAD 的完整 40 位 SHA>",
  "reproCommand": "可执行的复现命令",
  "actual": "当前实际失败现象",
  "expected": "期望正确结果",
  "firstFailingPredicate": "首个失败断言描述",
  "failureOutput": { "path": "failure.log", "sha256": "<64位小写SHA256>" },
  "ownershipChain": [
    { "path": "方块长沙/src/entry.mjs", "symbol": "entryFn" },
    { "path": "方块长沙/src/state.mjs", "symbol": "ownerFn" }
  ],
  "writeFiles": [
    { "path": "方块长沙/src/state.mjs", "state": "existing", "reason": "修改原因" }
  ],
  "readonlyDeps": [
    "方块长沙/src/entry.mjs"
  ],
  "acceptanceCommands": {
    "positive": ["正向验证命令"],
    "negative": ["负向/边界验证命令"]
  }
}
```
- **`readonlyDeps` 为必填数组**（无只读依赖时可传 `[]`；元素为相对路径字符串或 `{ "path": "..." }`，缺该字段会报 `MISSING_FIELD`）。
- `ownershipChain` 至少 **2 个节点**（入口 → 调用者/状态所有者），每个 `{ path, symbol }` 必须真实存在于仓库源码中。
- `writeFiles` 每项必填 `path` 与 `reason`；若 `state: "absent"`（新增文件），必须附带 `callerRef: { "path": "...", "symbol": "..." }` 且对应文件与符号真实存在。
- `failureOutput`（或 `evidenceFiles` 数组）可指向单据同目录或仓内文件，必须带精确 64 位 `sha256`。
- **退出码精确边界**：
  - `0`（`OK`）：仅表示已签发基线回执，不代表任务完成或上线。
  - `1`（`FAIL`）：必填字段缺失/非法、`baselineHead` 不符、证据缺失/SHA-256 不匹配、`writeFiles` 路径非法/受保护/敏感/缺 `reason`/不存在、或 `absent` 文件缺少/无效 `callerRef`；**不升级为 2**。
  - `2`（`INVESTIGATE`）：归属明确未知（`unknownOwnership: true` 或 `ownershipStatus: "unknown"`）、`ownershipChain` 缺失或 `<2`、或 `ownershipChain` 节点文件/符号不存在 → **禁止发实现单，先派只读调查**（含任一 INVESTIGATE 项时整体优先级高于 1）。
