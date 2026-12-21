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
| **线上前端 (`https://play.wurank.top/`)** | `480bb738` (`version: 0.1.0`，`target: public`，`dirty: false`) | 实测线上前端、账号服、城市服三端对齐代码基线 `480bb73834080e0f104de9bae9fd6b4a125decac`（`driftFlags: []`，`rawSourceVerified: true`） |
| **线上账号服 (`/v1/health`)** | `ok: true` / `commit: 480bb738...` | `serviceName: "account"`，`protocolVersion: 1`；**systemd（`block-world-account.service`）** 通过 `/opt/block-world/dist/build-info.json -> /var/www/block-world/build-info.json` 软链读取最新 `commit` 并已重启刷新 |
| **线上城市服 (`/health`)** | `ok: true` / `commit: 480bb738...` | `serviceName: "city"`，`protocolVersion: 2`；**systemd（`block-world-city.service`）** 通过 `/opt/block-world/dist/build-info.json -> /var/www/block-world/build-info.json` 软链读取最新 `commit` 并已重启刷新 |
| **本地 `main`（唯一发版/开发真源）** | 代码基线 `480bb738`（含 R201 文档收口提交并已推送 `origin/main`） | 完成 V3.3 欢迎页单变体截断解除、HDR `main` renderTarget 预编译与三处懒加载泄漏封堵（`629ca0b6`）及 V3.4 封面下 4 阶段独立分帧预热状态机与四组懒加载拆包（`480bb738`）；工作区干净（`dirty=false`、`hasNul=false`、`hasReferences=false`） |
| **远端 `origin/main`** | 与本地 `main` 同步（`ahead=0 / behind=0`） | 已常规 `git push origin main` 同步最新主干（严禁 `git push --force`） |
| **远端 `origin/wave7-aesthetic-release`** | `70d78600` | 2026-12-18 五层架构生产接线专项快照，**不作为现行发版真源** |
| **远端 `origin/gh-pages`** | `b86fbe24` | 停留在 Wave 15（`57243a4b`）历史快照，**不作为现行发版真源** |
| **运行时画质默认档案** | `next-gen4-preview`（`aligned: true`） | `src/art-profile.mjs:1`（`DEFAULT_ART_PROFILE_ID`）与 `src/world.mjs:1264` 均已统一为 `'next-gen4-preview'`（`0cae40f7`），`'legacy-gen1'` / `'route-b-2024'` 冻结参数完整保留 |

### 分支真源与工作区卫生口径（2026-12-21 终态）

- **分支真源**：当前发版与开发真源为**本地 `main`**，并已常规推送至 **`origin/main`**（`ahead=0 / behind=0`，严禁 `git push --force`）。`origin/gh-pages` 与 `origin/wave7-aesthetic-release` 为历史/专项快照，不作为现行发版真源。
- **工作区卫生**：根目录 0 字节异常文件 `nul` 已清理（`hasNul=false`），`references/` 已加入 `.gitignore`（`e1dfd488`，目录本身完整保留，`hasReferences=false`），工作区干净（`dirty=false`）。
- **后端部署架构与 `commit` 注入（三层口径，已实测更正）**：
  - **生产运行时真实架构（`systemd` + `nginx`，非 Docker）**：主机 `129.146.35.57` 无 Docker，运行 `block-world-account.service`、`block-world-city.service` 与 `nginx.service`（`WorkingDirectory=/opt/block-world`，前端静态目录 `/var/www/block-world`）。已增量同步最新公网前端包并重启 `systemd` 服务，**实测三端对齐 `480bb73834080e0f104de9bae9fd6b4a125decac`（`driftFlags: []`）**。
  - **Docker Compose 静态模板（`deploy/Dockerfile`、`deploy/compose.yaml`）**：`account`/`city-official`/`city` 三服务显式 `target`、`build.args` 与 `environment.BLOCK_WORLD_COMMIT` 已完成**静态配置层（L1）**接入及合并字段/端口契约单测（`edda612b`）；**Docker 镜像构建层（L2）**本机未实测（当前生产未使用 Docker）。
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
| **三项拍板收口：忽略 `references/`、非破坏性合并 `origin/main` 与统一默认画质档案（R197）** | 2026-12-21 / `e1dfd488` → `6f3231e9` | ✅ 已上线 | `e1dfd488` 将 `references/` 加入 `.gitignore`；`193ac5cf` 用 `--allow-unrelated-histories -s ours` 合并 `origin/main`（`behind=0`）；`0cae40f7` 统一 `DEFAULT_ART_PROFILE_ID = 'next-gen4-preview'`（9 套单测 72/72 PASS、`artProfile.aligned=true`、Codex 复审 `PASS` `rcpt_477d5ca6243d40d7a241`）（见[其他.md](台账/其他.md#r197-忽略-references非破坏性合并-originmain-与统一默认画质档案2026-12-21)） |
| **工程尾项全清与线上三端同步发版（R198）** | 2026-12-21 / `0bd28e54` → `03ce36b7` | ✅ 已上线 | 4 项 `perf-contract` 基线失败与 32 条历史单测全部清零，含 3 处真实源码修复（`pixel-surfaces.mjs` uniforms 守卫、`app.mjs` 欢迎页应用便携档案回归、`world.mjs` 分块提交 `neonTrim` 初始状态），`bbb1f892`/`0b620453`/`03ce36b7` 全线过异族审查；`architecture-guard`（`pointLights=0/0`）、`npm run build`（515 分块）、`repo-guard --all`（19494 文件）、`export-public.test.mjs`（2/2 PASS，18786 文件）全过；前后端同步发版 `play.wurank.top`（含 `/opt/block-world/server/account/` 2 处补丁），三端实测对齐 `03ce36b7`（见[其他.md](台账/其他.md#r198-工程尾项全清与线上三端同步发版2026-12-21)） |
| **全图 515 块画质/性能升级与 V3 出生点水合竞态根治发版（R199）** | 2026-12-21 / `72eb0263` → `9a9a9504` | ✅ 已上线 | 全图 515 块商业裙楼立面/512px 草坪树冠/路灯 Bloom 治理/首屏预载 46→6/江岸减面与主角轮廓光升级（`72eb0263`..`0a7ec311`）叠加 V3 主题提交 `9a9a9504`（新增 `spawn-hydration-coordinator.mjs` 根治首次建角出生点水合竞态、优化欢迎页延迟 PMREM 与切片加载，异族复审 R2 PASS `rcpt_3b3d5360e4284a8590dc`，12 组定向单测 81/81）；`guard:architecture`（`checkedFiles=375, pointLights=0/0`）、`npm run build`（515 分块）、`repo-guard --all`（19494 文件）、`build:beta`（6925 文件，508.09 MiB，`audit:static` PASS）全过；增量同步 13 文件至 `play.wurank.top` 并重启双服务，三端实测对齐 `9a9a9504`（见[其他.md](台账/其他.md#r199-全图-515-块画质性能升级v3-出生点水合竞态根治与线上三端对齐发版2026-12-21)） |
| **V3.1/V3.2 首次建角 3/3 一次进入与 CPU CubeUV 线上实测（R200）** | 2026-12-21 / `64993d24` → `f83070bc` | ✅ 已上线 | V3.1（`64993d24`，异族复审 R2 PASS `rcpt_c1fd0e7c78844cf286e7`）根治 `welcomeLite` 在途任务复用竞态与 `wuyi` 浏览器延迟景区水合竞态，落地欢迎页分帧着色器预编译；V3.2（`f83070bc`，异族审查 MINOR 放行 `rcpt_08e3ff70ddd24c8f9f51`）统一 `quickTravelTo()` `await ensureWorldScenicCompounds()`，以 CPU 原生 `336×256` `CubeUVReflectionMapping` `DataTexture` 替代运行时 `PMREMGenerator.fromScene()`（单模式烘焙 `8.0–10.9 ms`，零 `NaN/Inf`）；线上 `play.wurank.top` 三端对齐 `f83070bc`（`driftFlags: []`），RTX 5080 全新无档首次建角 3 锚点（五一 `-3_0` / 杜甫江阁 `-4_1` / 坡子街 `-4_0`）**3/3 一次进入成功、0 回弹、0 报错**，`preReadyMaxLongTaskMs = 316 ms`（达标）；残留 `postReadyMaxLongTaskMs = 6776 ms`（`v3-first-3d-render` 内 `~5.95s` 同步阻塞）及公网 `coldLoadReadyMs` 待 V3.3 专项攻坚（见[其他.md](台账/其他.md#r200-v31v32-首次建角-33-一次进入与-cpu-cubeuv-线上实测2026-12-21)） |
| **V3.3/V3.4 首帧 346ms 达标、零懒加载泄漏与公网终验（R201）** | 2026-12-21 / `629ca0b6` → `480bb738` | ✅ 已上线 | V3.3（`629ca0b6`，异族复审 R2 MINOR 放行 `rcpt_f2fb17881e834cff9d32`）解除欢迎页单变体截断、对齐 HDR `main` renderTarget 预编译并封堵 `wuyi`/`changsha-building-interiors`/`lan-panel` 三处懒加载泄漏（`chunk-app` `2322.7 KB → 1555.8 KB`）；V3.4（`480bb738`，异族复审 R2 MINOR 放行 `rcpt_1822966952f4407481ba`）引入封面下 4 阶段独立分帧预热状态机（`materials → shadow → planar → post → ready`，全阶段异常隔离）并拆出 `g4-city-life-micro`/`g4-cinema-hud`/`g4-water-micro-detail`/`i18n-en` 懒加载（`chunk-app` 降至 `1533.2 KiB`）；公网 RTX 5080 终极实机验收（`play.wurank.top` 三端对齐 `480bb738`，`driftFlags: []`）：`preReadyMaxLongTaskMs = 232 ms`（`< 800 ms` PASS）、`postReadyMaxLongTaskMs = 346 ms`（`< 500 ms` PASS，较 V3 `6846 ms` 降幅 `94.9%`）、`v3-first-3d-render = 8.2 ms`（`-99.9%`）、7/7 懒加载 chunk 欢迎页请求全为 `0`、全新无档首次建角 3 锚点（五一 / 杜甫江阁 / 坡子街）**3/3 一次进入成功、0 回弹、0 报错**（见[其他.md](台账/其他.md#r201-v33v34-首帧-346ms-达标零懒加载泄漏与公网终验2026-12-21)） |

> **早期 v0.2–v0.4 验收口径说明**：数据来自对应提交正文回执及 2026-12-15 实施工作树；配送审计入口为 [audit-delivery-routes.mjs](../../方块长沙/scripts/audit-delivery-routes.mjs)，电驴性能脚本为 [benchmark-scooter.mjs](../../方块长沙/scripts/benchmark-scooter.mjs)。

---

## 三、 剩余备注 / 基线存量项

1. **Docker Compose 镜像构建层（L2）**：本机未实测（当前生产为 `systemd` + `nginx`；`/opt/block-world/server/account/` 2 处小改动已于 R198 同步上线）。
2. **软件 WebGL 吞吐限制**：SwiftShader 软件 WebGL 下 `browser-scooter` 仍受软件渲染吞吐限制超时；RTX 5080 原生 WebGL2 已实测通过（1m24s，0 控制台/页面错误）。
3. **公网冷加载与流式观测备注（基于 `480bb738` 线上 RTX 5080 终验）**：V3.3/V3.4 已将首帧长任务压至 `postReadyMaxLongTaskMs = 346 ms`（`< 500 ms` PASS，较 V3 `6846 ms` 降幅 `94.9%`）；公网冷加载 `13.56s` 中跨洋 TTFB `1.53s` + DCL `3.27s`，且五一 `4.02s` 进场后 `4.5s` 截屏时近景网格仍在公网流式加载中。

---

## 四、 已废止 / 历史冻结（勿与现行状态混淆）

- **已废止方向**：R190（2026-12-03）盲评遗留的“10 分钟具名 NPC 委托链 + 摄影玩法化 + 路线终点演出”，以及 Stage 17“无玩法世界”旧定位；原 R193（`2323ba07`）剧情任务与摄影评分奖励亦已退出产品验收口径。
- **已冻结台账与局限**：原 [探图与改进台账.md](./探图与改进台账.md) 已冻结（新条目统一写入 [台账/索引.md](./台账/索引.md) 对应主题文件）；R186（20 组隔离试筛净空数学不可行证书）为已知局限。
- **历史文档**：早期提交、阶段验收与性能剖析见 [开发状态历史](archive/development-status-history.md)；公开部署流程见 [内测网站部署与验收指南](内测网站部署与验收指南.md)。
