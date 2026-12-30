# 方块世界（Block World）工作区导航与工程规范

## 1. 目录结构（双目录分离）
- **`方块长沙/`**：核心游戏工程代码（Three.js + Node.js ESM）。**所有开发、测试、构建命令均在此子目录内执行。**
- **`研究资料/`**：PRD、总计划、现役主题台账（入口 `研究资料/docs/台账/索引.md`，原 `研究资料/docs/探图与改进台账.md` 已冻结，仅作历史查阅）、工程契约（`研究资料/docs/development-contract.md`）与历史验证报告。拆分前后的历史入口与路径对照见 `研究资料/docs/历史资料阅读导航.md`。

## 2. 必跑验证命令（在 `方块长沙/` 下执行）
- 统一验收：`cd 方块长沙 && npm run verify`（按 `package.json` 顺序依次执行 `node scripts/guard/architecture-guard.mjs`、`npm test`、`npm run build`、`node scripts/guard/repo-guard.mjs --all`、`npm run perf:contract`、`node scripts/guard/ux-redline-guard.mjs`；体验红线守卫为末步，不可省略）
- 单元测试：`cd 方块长沙 && npm test`（调用 `node scripts/test-timing.mjs all`，`--help` 可查完整参数）。并发数按档位动态计算：重档（`all`/`slow`/`timing`）为 `1.5 GiB/槽`、上限 `16`；轻档（`fast`/`changed`）为 `0.5 GiB/槽`、上限 `20`（可用 `TEST_CONCURRENCY` 覆写，不设固定并发数）。日常推荐增量 `npm run test:changed` 与低 token 紧凑全量 `npm run test:agent`（`all --compact`），用例数以实时输出为准。
- 隔离 Worktree 依赖与只读预检：新切 worktree 缺失 `node_modules` 时执行 `cd 方块长沙 && npm run worktree:bootstrap`（CJK 安全 Node Junction，避免手敲中文 `mklink /J`）；快速 8 合 1 只读预检执行 `cd 方块长沙 && python -B scripts/ops/r20-preflight.py --repo ..`；机群失败评测 `npm run eval:fleet:tools` / `npm run eval:fleet`。
- 体验红线守卫：`cd 方块长沙 && npm run guard:ux`（校验体验红线 G1/G2/G3/G5，亦为 `npm run verify` 末步）
- 构建与资产校验：`cd 方块长沙 && npm run build`（含 `check-building-assets.mjs` 与 `build.mjs`）
- 发版验收：`cd 方块长沙 && npm run verify:release`（先完整执行 `npm run verify`，再校验 `dist/build-info.json` 的 `rawSourceVerified === true`，随后执行 `npm run test:browser`，最后执行 `python scripts/r11-real-walk.py`；真机步行位于浏览器测试之后，不可省略）
- 门禁局部运行与帮助：`cd 方块长沙 && npm run gate:run -- --profile r17 --only route_json_integrity --workers 1`（不启浏览器，局部完成退出 1、不签票；仅完整内置 R17 可用多 worker，`--diagnostic-reuse` 仅本地诊断、不得签票）；帮助入口：`npm run gate:run -- --help`、`npm run dispatch:prepare -- --help`（均在 `方块长沙/` 执行）
- 本地开发服务：`cd 方块长沙 && npm run dev`（默认监听 `http://127.0.0.1:4173`）

## 3. 项目硬红线
- **产品宪法与反惯性准则**：所有玩法、UI 与版本规划必须遵守 `研究资料/docs/方块长沙-生活沙盒与经济版本计划-20261214.md`：
  1. **绝不教人玩游戏**：世界对玩家永远平行敞开、零前置解锁，禁止强制线性新手引导、每日签到或体力卡控；免费步行漫游与街头零本钱打工永久保留；**产品目标**为共享单车/共享电动车/共享汽车按小时计费（**当前实现**按起步时段分段计时，与小时计费目标尚待对齐，详见 `方块长沙-生活沙盒与经济版本计划-20261214.md` 的 2026-12-22 对账注记）；正式钓鱼入口强制 `requirePaidGear: true`，鱼竿与饵料按现实物价租购付费（目录中 0 价条目仅作兼容枚举/未启用），不做违背现实的白给资产。
  2. **去游客摆拍思维**：相机/明信片/印章/导览完全退居后台可选工具，严禁将其写为经济奖励条件、核心玩法闭环或版本验收终点。
  3. **经济是自由玩具放大器（完全 1:1 现实长沙物价）**：全游戏严格锚定 **1 长沙币 = 1 元人民币**（禁止暗箱缩放：饮品小吃、共享出行分段计费、饵料一包多竿、载具二手/新车售价均按现实长沙 1:1 定价）；挣钱与花钱平行上线、即时改变操作手感或社交表现；**离线、局域网、官方线、社区服共用本人便携角色档案，允许玩家自行决定是否改档，不做经济反作弊；服务端仅保护账号安全、互动同意与运行资源**；新增 `PointLight` 必须为 `0`。
  4. **拒绝毛坯、宁精勿滥**：每个模块必须精细打磨出真正吸引玩家反复体验的细节与记忆点（如真实物价与时空差价、饮品的品牌/品种/名字/杯型/小料、钓鱼的拉扯手感与大货反馈），严禁只做“能过单测的毛坯壳子”敷衍交差。
- **诚实工程契约**：严格遵守 `研究资料/docs/development-contract.md`，严禁伪造未测绘 GPS 坐标，严禁将估算数据标记为实测。
- **Git 大文件防入库**：`方块长沙/data/raw/` 等目录下存在 >50MB 乃至 >100MB 的原始地理数据（如 `*.tif`），执行 `git add` / `git commit` 前必须先查 `git status`，严禁将大体积二进制原始文件或构建垃圾提交入库。
- **台账同步**：原 `研究资料/docs/探图与改进台账.md` 已冻结，只读保留，禁止追加；若任务要求更新探图/改进记录，按既有格式追加至 `研究资料/docs/台账/` 对应主题页，并在 `研究资料/docs/台账/索引.md` 登记一行（编号顺延、链接到新条目标题）。归档、制作输入与历史原件规则见 `研究资料/docs/历史资料阅读导航.md`。

## 4. 规则 ↔ 强制器对照表

| 规则 / 红线 | 强制器 / 校验入口 | 触发时机 | 覆盖范围与说明 |
|---|---|---|---|
| **R1 大文件防入库（>50 MiB）** | `.githooks/pre-commit` → `方块长沙/scripts/guard/repo-guard.mjs --staged`；`npm run verify` 调用 `--all` | `git commit` 前自动拦截；`npm run verify` 全量复核 | 上限 `50 MiB`（`52,428,800` 字节）。`--staged` 检查暂存区新增/修改 blob 体积（支持中文/空格路径与部分暂存），超限阻断并提示 `git restore --staged`；`--all` 检查全部已跟踪文件 blob |
| **R2 禁入库路径（raw/dist/node_modules/.env 等）** | `.githooks/pre-commit` → `方块长沙/scripts/guard/repo-guard.mjs --staged`；`npm run verify` 调用 `--all` | `git commit` 前自动拦截；`npm run verify` 全量复核 | 阻断新增/强加的 `方块长沙/data/raw/**`、任意层级 `dist/`、`node_modules/`、`.openai-cache/`、精确 `.env`、`.env.*`、`*.env.local`。白名单放行 `.env.example` 与 `研究资料/artifacts/clearance-r171..r175/`；存量基线记录于 `方块长沙/scripts/guard/r2-baseline.json`，只信任 HEAD 中基线，禁止新增条目或篡改 OID（仅允许缩减），OID 一致的存量文件告警并跳过 |
| **五层架构与光照红线** | `方块长沙/scripts/guard/architecture-guard.mjs`（`npm run verify` 首步） | `npm run verify` / `npm run guard:architecture` | 校验五层依赖边界，并要求新增 `PointLight` 为 `0` |
| **体验红线守卫（UX G1/G2/G3/G5）** | `方块长沙/scripts/guard/ux-redline-guard.mjs`（`npm run guard:ux`，`npm run verify` 末步） | `npm run verify` / 手动执行 | 校验体验红线 G1/G2/G3/G5，违例阻断 |
| **建筑资产与构建完整性** | `方块长沙/scripts/check-building-assets.mjs` + `build.mjs`（`npm run build`） | `npm run verify` / 手动执行 | 校验建筑资产引用与产物构建 |
| **自动化回归与守卫隔离测试** | `npm test`（含 `tests/repo-guard.test.mjs`）、`npm run perf:contract`、`npm run test:browser`、`python scripts/r11-real-walk.py` 与 `npm run verify` / `npm run verify:release` | 提交前 / 任务验收 / 发版 | 统一验收入口：`npm run verify`（步骤顺序与末步体验红线守卫见第 2 节）；发版入口：`npm run verify:release`（先 `verify`，再校验 `rawSourceVerified`、浏览器测试，最后真机步行） |
| **诚实工程契约（严禁伪造未测绘 GPS）** | 人工核实（对照 `研究资料/docs/development-contract.md`） | 涉及坐标/数据源改动时人工审查 | 机器守卫不替代人工判断，严禁伪造未测绘 GPS 或将估算数据标为实测 |
| **探图/改进台账同步** | 人工核实（`研究资料/docs/台账/索引.md` 与对应主题页） | 任务要求更新台账时 | 按既有格式追加真实核验记录至主题页并在索引登记；冻结原台账只读，禁止追加 |

## 5. 提交规范

- 一主题一提交。提交正文必须包含本次 `npm test` 的摘要行与 `npm run build` 的构建结果。
- 原探图与改进台账已冻结，只读保留，禁止追加。自拆分起，新条目追加到 `研究资料/docs/台账/` 下对应主题文件，并在 `索引.md` 增加一行，链接到新条目；冻结文件（`研究资料/docs/archive/`、`方块长沙/data/authoring/`、旧 PRD、旧性能报告、历史验收原文等）按 [历史资料阅读导航](./研究资料/docs/历史资料阅读导航.md) 查阅，不得改写。
- 检索台账时排除 `研究资料/artifacts/**` 下的文档快照。仓库根目录检索示例：`rg -g '*.md' -g '!研究资料/artifacts/**' '关键词' 研究资料`。
- 迭代提速、送审反假阳性清单、自由度防回归与三源盲测规范见 [高效迭代与门禁沉淀规范](./研究资料/docs/高效迭代与门禁沉淀规范.md)（复用门禁底座 `方块长沙/scripts/lib/fast-gate-core.py`，增量上线统一用 `方块长沙/scripts/ops/deploy-incremental.mjs`；现役命令索引、局部示例与帮助入口见该规范第一、二节）。
- 项目内置按需技能（`.claude/skills/` 与 `.agents/skills/` 同步维护，避免本文件膨胀）：`blockworld-workflow`（工作目录/单测/worktree/派工单 schema）、`blockworld-windows-shell`（PowerShell 5.1/BOM/GBK/无 `/tmp`）、`blockworld-gates-and-browser`（Playwright/角色定制页入口/`probe-policy`/反假阳性排障）。
