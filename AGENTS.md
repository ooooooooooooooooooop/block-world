# 方块世界（Block World）工作区导航与工程规范

## 1. 目录结构（双目录分离）
- **`方块长沙/`**：核心游戏工程代码（Three.js + Node.js ESM）。**所有开发、测试、构建命令均在此子目录内执行。**
- **`研究资料/`**：PRD、总计划、探图台账（`研究资料/docs/探图与改进台账.md`）、工程契约（`研究资料/docs/development-contract.md`）与历史验证报告。

## 2. 必跑验证命令（在 `方块长沙/` 下执行）
- 统一验收：`cd 方块长沙 && npm run verify`（依次执行 `npm test`、`npm run build` 与 `repo-guard.mjs --all`）
- 单元测试：`cd 方块长沙 && npm test`（执行 `node --test --test-concurrency=3 tests/*.test.mjs`）。用例数以 `npm test` 实时输出为准。
- 构建与资产校验：`cd 方块长沙 && npm run build`（含 `check-building-assets.mjs` 与 `build.mjs`）
- 本地开发服务：`cd 方块长沙 && npm run dev`（默认监听 `http://127.0.0.1:4173`）

## 3. 项目硬红线
- **产品宪法与反惯性准则**：所有玩法、UI 与版本规划必须遵守 `研究资料/docs/方块长沙-生活沙盒与经济版本计划-20261214.md`：
  1. **绝不教人玩游戏**：世界对玩家永远平行敞开、零前置解锁，禁止强制线性新手引导、每日签到或体力卡控；免费步行漫游与街头零本钱打工永久保留；共享单车/共享电动车/共享汽车按小时计费，鱼竿与饵料按现实物价租购付费，不做违背现实的白给资产。
  2. **去游客摆拍思维**：相机/明信片/印章/导览完全退居后台可选工具，严禁将其写为经济奖励条件、核心玩法闭环或版本验收终点。
  3. **经济是自由玩具放大器（完全 1:1 现实长沙物价）**：全游戏严格锚定 **1 长沙币 = 1 元人民币**（禁止暗箱缩放：饮品小吃、共享出行分段计费、饵料一包多竿、载具二手/新车售价均按现实长沙 1:1 定价）；挣钱与花钱平行上线、即时改变操作手感或社交表现；**离线、局域网、官方线、社区服共用本人便携角色档案，允许玩家自行决定是否改档，不做经济反作弊；服务端仅保护账号安全、互动同意与运行资源**；新增 `PointLight` 必须为 `0`。
  4. **拒绝毛坯、宁精勿滥**：每个模块必须精细打磨出真正吸引玩家反复体验的细节与记忆点（如真实物价与时空差价、饮品的品牌/品种/名字/杯型/小料、钓鱼的拉扯手感与大货反馈），严禁只做“能过单测的毛坯壳子”敷衍交差。
- **诚实工程契约**：严格遵守 `研究资料/docs/development-contract.md`，严禁伪造未测绘 GPS 坐标，严禁将估算数据标记为实测。
- **Git 大文件防入库**：`方块长沙/data/raw/` 等目录下存在 >50MB 乃至 >100MB 的原始地理数据（如 `*.tif`），执行 `git add` / `git commit` 前必须先查 `git status`，严禁将大体积二进制原始文件或构建垃圾提交入库。
- **台账同步**：若任务要求更新探图/改进记录，按既有格式追加至 `研究资料/docs/探图与改进台账.md`。

## 4. 规则 ↔ 强制器对照表

| 规则 / 红线 | 强制器 / 校验入口 | 触发时机 | 覆盖范围与说明 |
|---|---|---|---|
| **R1 大文件防入库（>50 MiB）** | `.githooks/pre-commit` → `方块长沙/scripts/guard/repo-guard.mjs --staged` | `git commit` 前自动拦截；`npm run verify` 全量复核 | 仅检查暂存区 blob 体积（支持中文/空格路径与部分暂存），超 50 MiB 阻断并提示 `git restore --staged` |
| **R2 禁入库路径（raw/dist/node_modules/.env 等）** | `.githooks/pre-commit` → `方块长沙/scripts/guard/repo-guard.mjs` | `git commit` 前自动拦截；`npm run verify` 全量复核 | 阻断新增/强加的 `方块长沙/data/raw/**`、`dist/`、`node_modules/`、`.openai-cache/`、`.env*`（放行 `.env.example` 与 `研究资料/artifacts/clearance-r171..r175/`；存量基线记录于 `r2-baseline.json`） |
| **建筑资产与构建完整性** | `方块长沙/scripts/check-building-assets.mjs` + `build.mjs`（`npm run build`） | `npm run verify` / 手动执行 | 校验建筑资产引用与产物构建 |
| **自动化回归与守卫隔离测试** | `npm test`（含 `tests/repo-guard.test.mjs`）与 `npm run verify` | 提交前 / 任务验收 | 统一验收入口：`npm test && npm run build && node scripts/guard/repo-guard.mjs --all` |
| **诚实工程契约（严禁伪造未测绘 GPS）** | 人工核实（对照 `研究资料/docs/development-contract.md`） | 涉及坐标/数据源改动时人工审查 | 机器守卫不替代人工判断，严禁伪造未测绘 GPS 或将估算数据标为实测 |
| **探图/改进台账同步** | 人工核实（`研究资料/docs/探图与改进台账.md`） | 任务要求更新台账时 | 按既有格式追加真实核验记录 |

## 5. 提交规范

- 一主题一提交。提交正文必须包含本次 `npm test` 的摘要行与 `npm run build` 的构建结果。
- 原探图与改进台账已冻结。自拆分起，新条目追加到 `研究资料/docs/台账/` 下对应主题文件，并在 `索引.md` 增加一行，链接到新条目。
- 检索台账时排除 `研究资料/artifacts/**` 下的文档快照。仓库根目录检索示例：`rg -g '*.md' -g '!研究资料/artifacts/**' '关键词' 研究资料`。
