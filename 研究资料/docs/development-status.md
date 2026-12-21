# 开发状态（2026-12-21 对账更新）

> [!IMPORTANT]
> **唯一只读实时状态探针**：`cd 方块长沙 && npm run status:snapshot`（离线用 `cd 方块长沙 && npm run status:snapshot -- --offline --json`）。任何状态判断、发版复核与会话交接**必须先跑此探针**，不再凭记忆拼接文档。
>
> **现行产品基准（2026-12-14 纠偏定稿）**：唯一执行基准为 [方块长沙-生活沙盒与经济版本计划-20261214.md](./方块长沙-生活沙盒与经济版本计划-20261214.md)（核心：**去线性说教、去游客拍照收尾、以「挣钱—消费—整活」单货币 1:1 现实物价经济与平行敞开生活玩法为主轴**；新增 `PointLight` 必须为 `0`）。
>
> **常驻自动发版约定（2026-12-17 授权）**：用户已在线程 [全力完善项目细节](t3-thread://v2/18bc6fb8-8d99-492b-b89b-b09cd8941a90/bbe231fe-9c07-4cb2-8a5b-84d932ce5d89) 明确授权「**以后每完成一个版本审核完就自动发布**」。每版过门禁与审查后自动发布至 `https://play.wurank.top/` 并核验线上回执。

---

## 一、 线上与仓库实时快照（2026-12-21 实测，以 `npm run status:snapshot` 为准）

| 维度 | 当前值 | 说明 |
| --- | --- | --- |
| **线上前端 (`https://play.wurank.top/`)** | `2dc0b0b8` (`version: 0.1.0`) | `builtAt: 2026-12-20T14:36:47.355Z`，`dirty: true`（`nul` 已清理，但 `references/` 按安全红线保留未跟踪）；`assets/models/nongeo-props/catalog.json` 返回 `HTTP 200` |
| **线上账号服 (`/v1/health`)** | `ok: true` | `serviceName: "account"`，`protocolVersion: 1`，`registrationMode: "invite"`，`commit: "unknown"`（后端 `commit` 注入：静态配置层 L1 已修，镜像构建层 L2 与部署后运行时层 L3 待下次发版复验） |
| **线上城市服 (`/health`)** | `ok: true` | `serviceName: "city"`，`protocolVersion: 2`，`enabledCities: ["changsha"]`，`commit: "unknown"`（后端 `commit` 注入：静态配置层 L1 已修，镜像构建层 L2 与部署后运行时层 L3 待下次发版复验） |
| **本地 `main`（唯一发版/开发真源）** | `2dc0b0b8` | 经审核过门禁后自动发版 `play.wurank.top`；相对 `origin/main` 为 `ahead 321, behind 4`；工作区 `hasNul=false`、`hasReferences=true` |
| **远端 `origin/main`** | `b1dacdfd` | 停留在 G4 发布快照，与本地 `main` 存在 `ahead 321, behind 4` 分叉（需用户拍板后再做非破坏性整合，严禁 `git push --force`） |
| **远端 `origin/wave7-aesthetic-release`** | `70d78600` | 2026-12-18 五层架构生产接线专项快照，**不作为现行发版真源** |
| **远端 `origin/gh-pages`** | `b86fbe24` | 停留在 Wave 15（`57243a4b`）历史快照，落后当前线上 `play.wurank.top`（`2dc0b0b8`），**不作为现行发版真源** |
| **运行时画质默认档案** | `next-gen4-preview`（`policy: "observe_only"`） | `src/world.mjs:1264` 默认启用 `NEXT_GEN4_PROFILE_ID`（`next-gen4-preview`），底层 `src/art-profile.mjs:1` 回退常量 `DEFAULT_ART_PROFILE_ID` 为 `'legacy-gen1'`；差异固定为只读 drift 观测项，未获产品明确决策前不修改运行时行为 |

### 分支真源与工作区卫生口径（2026-12-21 固化）

- **分支真源**：当前发版与开发真源为**本地 `main`**（经审核过门禁后自动发版 `play.wurank.top`）。`origin/main` 存在 `ahead 321, behind 4` 分叉，需用户拍板后再做非破坏性整合，**严禁 `git push --force`**。`origin/gh-pages` 与 `origin/wave7-aesthetic-release` 为历史/专项快照，不作为现行发版真源。
- **工作区卫生**：根目录 0 字节异常文件 `nul` 已安全清理（`hasNul=false`）。需明确 **`nul` 与 `references/` 是两个独立诊断标记**——`references/`（含 `nanning-official`）按安全红线保留未跟踪（`hasReferences=true`），因此删除 `nul` **不是** `dirty: false` 的充分条件（`build-info.json` 仍可能显示 `dirty: true`，待用户决定是否加入 `.gitignore` 或迁出仓库）。
- **后端 `commit` 注入（三层状态）**：`deploy/Dockerfile`（公共 `runtime` 阶段）与 `deploy/compose.yaml`（`account`/`city-official`/`city` 三服务显式 `target`、`build.args` 与 `environment.BLOCK_WORLD_COMMIT`）已完成**静态配置层（L1）**接入；**镜像构建层（L2）**与**部署后运行时层（L3）**待下次发布重建并重启线上服务后用 `npm run status:snapshot` 复验。
- **`art-profile` 漂移策略**：`src/art-profile.mjs:1`（`legacy-gen1`）与 `src/world.mjs:1264`（`next-gen4-preview`）的差异固定为只读 drift 观测项（`policy: "observe_only"`），未获产品明确决策前不修改运行时行为。

---

## 二、 现行进度总览（已合入 / 已上线）

| 阶段 / 批次 | 日期 / 提交 | 状态 | 摘要与实测证据 |
| --- | --- | --- | --- |
| **v0.2 经济底盘与街头玩具** | `48ef3def` | ✅ 已合入 | `npm run verify` 1,820/1,820；E2E 6/6；横屏 683 DrawCalls（门槛 755） |
| **v0.3 湘江钓鱼与鱼市** | `5b4e399a` | ✅ 已合入 | 1,861/1,861；E2E 7/7；钓鱼回收后额外 DrawCalls 0 |
| **v0.4 电驴、改装与配送** | 2026-12-15 | ✅ 已合入 | `npm run verify` 1,935/1,935；E2E 按套件汇总 8/8；24/24 配送回归通过（净收益比 1.404×） |
| **Wave 1–4 沙盒/交通/家具/派对合流（R191）** | 2026-12-17 | ✅ 已合入 | `npm run verify` 2,943/2,943 通过、`perf:contract` 31/31、515 分块构建、`repo-guard --all` OK（见[内容与UI.md](台账/内容与UI.md)） |
| **跨代画质重塑 `WP-G4` & `G4-Polish`** | 2026-12-17 | ✅ 已上线 | RTX 5080 `GEN-9` 6 机位零 `below-target-era`，`pointLights=0`；`world.mjs` 运行时默认已切 `next-gen4-preview`（见[跨代画质重塑.md](台账/跨代画质重塑.md)） |
| **五层解耦架构与公网服务上线** | 2026-12-18 / `70d78600` | ✅ 已上线 | `484b8a55` → `87fe524e` → `83ef91ac` → `a074352f` → `70d78600`，L1–L5 接线与 `architecture-guard` 落地 |
| **Wave 12 玩法精细化与主干接线（R192）** | 2026-12-18 / `25853718` | ✅ 已合入 | 定向单测 102/102、`perf:contract` 32/32、桌面/手机真实渲染与一键声音开关通过（全量 `npm test` 当时未跑） |
| **Wave 13 真机玩家旅程 E2E（R193）** | 2026-12-18/19 / `f8a3c1c7` | ⚠️ 基本通过 | `account-auth`、`economy`、`fishing` PASS；`scooter` 当时检出移动端 844×390 横屏重叠 10.25px（后续 Wave 14 已改样式，待复跑） |
| **Wave 14–27 性能与首屏瘦身** | 2026-12-19/20 / `da24ad94` → `e30fd620` | ✅ 已上线 | BVH 射线索引（11→55.6 FPS）、分片建块、移动端欢迎页优化与防循环重载、着色器瘦身、非视觉玩法包懒加载（首屏预载降 470KB / 减 7 文件） |
| **Wave 28 视觉修复** | 2026-12-20 / `20c56182` | ✅ 已上线 | 修复美孚洋行屋顶浮空灯笼、立面双层重叠窗格、右上角空黑圆余额框（定向 18/18 通过） |
| **Blade 1 遥测回放 + 非地理道具 + 太平街防埋道具（R194）** | 2026-12-20 / `2dc0b0b8` | ✅ 已上线 | 定向 31/31、`architecture-guard` OK（`pointLights=0/0`）、`repo-guard --all` OK、RTX 5080 `visual-replay` 4 视角 0 错误，已部署 `play.wurank.top` |
| **单一实时状态探针与工作区/部署治理（`single-brain-state-20261221` / R195）** | 2026-12-21 | ✅ WP-1/2/3/4 已验（L2/L3 待发版复验） | WP-1 `scripts/ops/status-snapshot.mjs` + `tests/status-snapshot.test.mjs` + `package.json`：12/12 单测通过，Codex 异族复审 `PASS`（`rcpt_e248dd9390514139b5e0`）；WP-2 `deploy/Dockerfile` + `deploy/compose.yaml` + `tests/deploy-commit-injection.test.mjs`：3/3 单测通过（含 `docker compose --profile official --profile community -f deploy/compose.yaml config --format json` 三服务默认 `unknown` 与 `deadbeef` 透传展开），Codex 异族审查 `MINOR`（`rcpt_da75ce82e06b4f5ca884`，零功能性缺陷，L1 静态配置层已验，L2/L3 待验）；WP-3 安全清理 0 字节 `nul`（`Exists=False`，`references/nanning-official` 完好保留），Codex 审查核验通过（`rcpt_4afd99046cbb41febb59`）（见[其他.md](台账/其他.md#r195-单一实时状态探针后端-commit-注入静态配置与工作区卫生收口2026-12-21)） |

> **早期 v0.2–v0.4 验收口径说明**：数据来自对应提交正文回执及 2026-12-15 实施工作树；配送审计入口为 [audit-delivery-routes.mjs](../../方块长沙/scripts/audit-delivery-routes.mjs)，电驴性能脚本为 [benchmark-scooter.mjs](../../方块长沙/scripts/benchmark-scooter.mjs)。

---

## 三、 明确待办 / 未收口项（经 2026-12-21 源码核实）

1. **`scooter` 移动端 `844×390` 横屏弹窗重叠（待实跑复验）**：R193 发现展开手机 `delivery` 时 `#smartphone-shell` 与 `#hud-balance` 重叠约 `10.25px`；Wave 14（`da24ad94`）已给 `#smartphone-shell` 增加 `height: min(var(--phone-height), calc(100dvh - 90px ...))`，**但尚未在最新构建上重跑 `browser-scooter.mjs` 复验**。
2. **钓鱼缺饵拒绝后状态未复位（小尾项，源码确认仍存在）**：[world.mjs](../../方块长沙/src/world.mjs#L6816) 在 `beginFishingCast` 失败时仅清空 `fishingCast=null`，尚未把 `river.phase` 从 `'charging'` 复位回 `'idle'`（离岸后恢复，非阻塞）。
3. **全量回归门禁待补跑**：Wave 12–28 与 `2dc0b0b8` 均为定向单测 + `npm run build` + `architecture-guard` + `repo-guard --all` 通过，**自 Wave 12 起尚未重新跑完一次全量 `npm test` / `npm run verify`**。
4. **Git 远端分支与工作区卫生**：
   - 本地 `main`（`2dc0b0b8`）与 `origin/main`（`b1dacdfd`）存在 `ahead 321, behind 4` 分叉，待用户拍板后再做非破坏性整合（严禁 `git push --force`）；`origin/gh-pages`（`b86fbe24`）与 `origin/wave7-aesthetic-release`（`70d78600`）已固定为历史/专项快照，不作为现行发版真源。
   - 根目录 0 字节 `nul` 已安全清理（`hasNul=false`），但 `nul` 与 `references/` 为独立诊断标记，`references/`（含 `nanning-official`）按安全红线保留未跟踪，因此 `build-info.json` 仍可能显示 `dirty: true`（待用户决定是否将 `references/` 加入 `.gitignore` 或迁出仓库）。
5. **后端 `commit` 注入发版复验（L2 / L3 待验）**：`deploy/Dockerfile`（公共 `runtime` 阶段）与 `deploy/compose.yaml`（`account`/`city-official`/`city` 三服务）已完成**静态配置层（L1）**接入，**镜像构建层（L2）**与**部署后运行时层（L3）**待下次发布重建镜像、重启线上服务后运行 `npm run status:snapshot` 复验。
6. **画质档案底层常量差异（只读观测项，`policy: "observe_only"`）**：`src/art-profile.mjs:1`（`legacy-gen1`）与 `src/world.mjs:1264`（`next-gen4-preview`）的差异固定为只读 drift 观测项，未获产品明确决策前不修改运行时行为。

---

## 四、 已废止 / 历史冻结（勿与现行状态混淆）

- **已废止方向**：R190（2026-12-03）盲评遗留的“10 分钟具名 NPC 委托链 + 摄影玩法化 + 路线终点演出”，以及 Stage 17“无玩法世界”旧定位；原 R193（`2323ba07`）剧情任务与摄影评分奖励亦已退出产品验收口径。
- **已冻结台账与局限**：原 [探图与改进台账.md](./探图与改进台账.md) 已冻结（新条目统一写入 [台账/索引.md](./台账/索引.md) 对应主题文件）；R186（20 组隔离试筛净空数学不可行证书）为已知局限。
- **历史文档**：早期提交、阶段验收与性能剖析见 [开发状态历史](archive/development-status-history.md)；公开部署流程见 [内测网站部署与验收指南](内测网站部署与验收指南.md)。
