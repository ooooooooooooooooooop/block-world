# 开发状态（2026-12-21 对账更新）

> [!IMPORTANT]
> **唯一只读实时状态探针**：`cd 方块长沙 && npm run status:snapshot`（离线用 `cd 方块长沙 && npm run status:snapshot -- --offline --json`）。任何状态判断、发版复核与会话交接**必须先跑此探针**，不再凭记忆拼接文档。
>
> **现行产品基准（2026-12-14 纠偏定稿）**：唯一执行基准为 [方块长沙-生活沙盒与经济版本计划-20261214.md](./方块长沙-生活沙盒与经济版本计划-20261214.md)（核心：**去线性说教、去游客拍照收尾、以「挣钱—消费—整活」单货币 1:1 现实物价经济与平行敞开生活玩法为主轴**；新增 `PointLight` 必须为 `0`）。
>
> **常驻自动发版约定（2026-12-17 授权）**：用户已在线程 [全力完善项目细节](t3-thread://v2/18bc6fb8-8d99-492b-b89b-b09cd8941a90/bbe231fe-9c07-4cb2-8a5b-84d932ce5d89) 明确授权「**以后每完成一个版本审核完就自动发布**」。每版过门禁与审查后自动发布至 `https://play.wurank.top/` 并核验线上回执。

---

## 一、 线上与仓库实时快照（2026-12-21 收口更新，实时值以 `npm run status:snapshot` 为准）

| 维度 | 当前值 | 说明 |
| --- | --- | --- |
| **线上前端 (`https://play.wurank.top/`)** | `d3b51375` (`version: 0.1.0`，待本次 `0cae40f7` + 文档提交发布对齐) | `2026-12-21T03:20:49Z` 实测五端对齐 `d3b51375`；`references/` 已加入 `.gitignore`（工作区将转 `dirty: false`） |
| **线上账号服 (`/v1/health`)** | `ok: true` / `commit: d3b51375...` | `serviceName: "account"`，`protocolVersion: 1`；真实部署为 **systemd（`block-world-account.service`，`WorkingDirectory=/opt/block-world`）**，通过软链 `/opt/block-world/dist/build-info.json -> /var/www/block-world/build-info.json` 读取最新 `commit` 并重启刷新 |
| **线上城市服 (`/health`)** | `ok: true` / `commit: d3b51375...` | `serviceName: "city"`，`protocolVersion: 2`；真实部署为 **systemd（`block-world-city.service`，`WorkingDirectory=/opt/block-world`）**，通过同一软链读取最新 `commit` 并重启刷新 |
| **本地 `main`（唯一发版/开发真源）** | 代码基线 `0cae40f7` | 经审核过门禁后自动发版 `play.wurank.top`；已非破坏性合并 `origin/main`（`behind=0`，含本轮文档提交后 `ahead=334`）；工作区干净（`dirty=false`、`hasNul=false`、`hasReferences=false`） |
| **远端 `origin/main`** | `b1dacdfd` | 已通过 `193ac5cf`（`-s ours --allow-unrelated-histories`）非破坏性合并为 `main` 祖先（`behind=0`）；是否 `git push` 至 GitHub 待用户确认 |
| **远端 `origin/wave7-aesthetic-release`** | `70d78600` | 2026-12-18 五层架构生产接线专项快照，**不作为现行发版真源** |
| **远端 `origin/gh-pages`** | `b86fbe24` | 停留在 Wave 15（`57243a4b`）历史快照，**不作为现行发版真源** |
| **运行时画质默认档案** | `next-gen4-preview`（`aligned: true`） | `src/art-profile.mjs:1`（`DEFAULT_ART_PROFILE_ID`）与 `src/world.mjs:1264` 均已统一为 `'next-gen4-preview'`（`0cae40f7`），`'legacy-gen1'` / `'route-b-2024'` 冻结参数完整保留 |

### 分支真源与工作区卫生口径（2026-12-21 终态）

- **分支真源**：当前发版与开发真源为**本地 `main`**（经审核过门禁后自动发版 `play.wurank.top`）。`origin/main`（`b1dacdfd`）已通过 `193ac5cf`（`--allow-unrelated-histories -s ours`）非破坏性合并为本地 `main` 祖先，100% 保留本地内容，`behind=0`（**严禁 `git push --force`**；是否常规 `git push` 至 GitHub 待用户确认）。`origin/gh-pages` 与 `origin/wave7-aesthetic-release` 为历史/专项快照，不作为现行发版真源。
- **工作区卫生**：根目录 0 字节异常文件 `nul` 已清理（`hasNul=false`），`references/` 已加入 `.gitignore`（`e1dfd488`，目录本身完整保留，`hasReferences=false`），工作区已恢复干净（`dirty=false`）。
- **后端部署架构与 `commit` 注入（三层口径，已实测更正）**：
  - **生产运行时真实架构（`systemd` + `nginx`，非 Docker）**：主机 `129.146.35.57` 无 Docker，运行 `block-world-account.service`、`block-world-city.service` 与 `nginx.service`（`WorkingDirectory=/opt/block-world`，前端静态目录 `/var/www/block-world`）。已建立软链 `/opt/block-world/dist/build-info.json -> /var/www/block-world/build-info.json` 并重启服务，**生产运行时层（`systemd` L3）已于 `2026-12-21T03:11:34Z` 实测三端对齐 `9db82e30`（`backend_account_commit_unknown` / `backend_city_commit_unknown` 已清零）**。
  - **Docker Compose 静态模板（`deploy/Dockerfile`、`deploy/compose.yaml`）**：`account`/`city-official`/`city` 三服务显式 `target`、`build.args` 与 `environment.BLOCK_WORLD_COMMIT` 已完成**静态配置层（L1）**接入及合并字段/端口契约单测（`edda612b`）；**Docker 镜像构建层（L2）**本机未实测（当前生产未使用 Docker）。
- **服务器源码同步说明（非阻塞备注）**：`/opt/block-world/server/` 与 `src/` 最后更新时间为 2026-12-18，相对当前 `HEAD` 仅 `server/account/account-http.mjs`（+1）与 `server/account/account-service.mjs`（+4/-1）有极小改动，尚未随前端包同步至 `/opt/block-world/server/`。
- **`art-profile` 漂移策略**：`src/art-profile.mjs:1`（`DEFAULT_ART_PROFILE_ID`）与 `src/world.mjs:1264` 已于 `0cae40f7` 统一为 `'next-gen4-preview'`（`aligned: true`），`'legacy-gen1'` 与 `'route-b-2024'` 冻结档案保留不变。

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
| **Wave 13 真机玩家旅程 E2E（R193）** | 2026-12-18/19 / `f8a3c1c7` | ✅ 已收口 | `account-auth`、`economy`、`fishing` PASS；原 `844×390` 横屏重叠已由 Wave 14 修复并经 `9db82e30` RTX 5080 原生 WebGL2 复验通过（`16.1%` / `40.6%`） |
| **Wave 14–27 性能与首屏瘦身** | 2026-12-19/20 / `da24ad94` → `e30fd620` | ✅ 已上线 | BVH 射线索引（11→55.6 FPS）、分片建块、移动端欢迎页优化与防循环重载、着色器瘦身、非视觉玩法包懒加载（首屏预载降 470KB / 减 7 文件） |
| **Wave 28 视觉修复** | 2026-12-20 / `20c56182` | ✅ 已上线 | 修复美孚洋行屋顶浮空灯笼、立面双层重叠窗格、右上角空黑圆余额框（定向 18/18 通过） |
| **Blade 1 遥测回放 + 非地理道具 + 太平街防埋道具（R194）** | 2026-12-20 / `2dc0b0b8` | ✅ 已上线 | 定向 31/31、`architecture-guard` OK（`pointLights=0/0`）、`repo-guard --all` OK、RTX 5080 `visual-replay` 4 视角 0 错误，已部署 `play.wurank.top` |
| **单一实时状态探针与工作区/部署治理（`single-brain-state-20261221` / R195）** | 2026-12-21 / `18c83e76`, `dae7c252`, `eced4419` | ✅ 已合入 | WP-1 `status-snapshot.mjs`（12/12 PASS，Codex `PASS`）；WP-2 `Dockerfile`/`compose.yaml` L1 注入；WP-3 清理 0 字节 `nul`；WP-4 收口活状态源与 R195 台账（见[其他.md](台账/其他.md#r195-单一实时状态探针后端-commit-注入静态配置与工作区卫生收口2026-12-21)） |
| **零尾巴收口：钓鱼复位、VM 夹具、区块死锁、`systemd` 三端对齐、离线延期自动恢复与 Compose 契约单测（R196）** | 2026-12-21 / `78a168b0` → `d3b51375` | ✅ 已上线 | 五端实测对齐 `d3b51375`（`2026-12-21T03:20:49Z`），含 `78a168b0`/`34f2af2f`/`9db82e30`/`b70ed93c`/`edda612b`/`d3b51375`，全部过 Codex 异族审查（见[其他.md](台账/其他.md#r196-零尾巴收口与生产-systemd-三端-commit-对齐2026-12-21)） |
| **三项拍板收口：忽略 `references/`、非破坏性合并 `origin/main` 与统一默认画质档案（R197）** | 2026-12-21 / `e1dfd488` → `0cae40f7` | ✅ 已过审（待最终发版） | `e1dfd488` 将 `references/` 加入 `.gitignore`；`193ac5cf` 用 `--allow-unrelated-histories -s ours` 合并 `origin/main`（`behind=0`）；`0cae40f7` 统一 `DEFAULT_ART_PROFILE_ID = 'next-gen4-preview'`（9 套单测 72/72 PASS、`artProfile.aligned=true`、Codex 复审 `PASS` `rcpt_477d5ca6243d40d7a241`）（见[其他.md](台账/其他.md#r197-忽略-references非破坏性合并-originmain-与统一默认画质档案2026-12-21)） |

> **早期 v0.2–v0.4 验收口径说明**：数据来自对应提交正文回执及 2026-12-15 实施工作树；配送审计入口为 [audit-delivery-routes.mjs](../../方块长沙/scripts/audit-delivery-routes.mjs)，电驴性能脚本为 [benchmark-scooter.mjs](../../方块长沙/scripts/benchmark-scooter.mjs)。

---

## 三、 剩余备注 / 基线存量项

1. **远端推送待确认**：本地 `main` 已非破坏性合并 `origin/main`（`behind=0`，含本轮文档提交后 `ahead=334`），尚未执行 `git push` 至 GitHub；待用户确认后可常规推送（严禁 `git push --force`）。
2. **存量 `tests/perf-contract.test.mjs` 基线失败（4 项，与 `0cae40f7` 无关）**：2026-12-21 A/B 基线对照（`git stash` 在 `193ac5cf` 实跑）证实以下 4 项为存量失败：`waiting chunks share a fast allowance`（`createChunkPipeline`）、`production spawn -3_0`（`pageSources:0`）、`world publication budgets actual buffer writes`、`source boundaries`（`home-shell.mjs` rAF）。后续版本可专单清理。
3. **长期维护备注**：
   - 全量 `npm test` / `npm run verify`（Wave 12 起均为定向单测 + 构建 + 双守卫 + 定向 E2E 通过，可按需在下一版节点补跑一次全量）。
   - Docker Compose 镜像构建层（L2）本机未实测（当前生产为 `systemd` + `nginx`；`/opt/block-world/server/` 自 2026-12-18 后仅 `account-http.mjs` +1 与 `account-service.mjs` +4/-1 未同步）。
   - SwiftShader 软件 WebGL 下 `browser-scooter` 仍受软件渲染吞吐限制超时；RTX 5080 原生 WebGL2 已实测通过（1m24s，0 控制台/页面错误）。

---

## 四、 已废止 / 历史冻结（勿与现行状态混淆）

- **已废止方向**：R190（2026-12-03）盲评遗留的“10 分钟具名 NPC 委托链 + 摄影玩法化 + 路线终点演出”，以及 Stage 17“无玩法世界”旧定位；原 R193（`2323ba07`）剧情任务与摄影评分奖励亦已退出产品验收口径。
- **已冻结台账与局限**：原 [探图与改进台账.md](./探图与改进台账.md) 已冻结（新条目统一写入 [台账/索引.md](./台账/索引.md) 对应主题文件）；R186（20 组隔离试筛净空数学不可行证书）为已知局限。
- **历史文档**：早期提交、阶段验收与性能剖析见 [开发状态历史](archive/development-status-history.md)；公开部署流程见 [内测网站部署与验收指南](内测网站部署与验收指南.md)。
