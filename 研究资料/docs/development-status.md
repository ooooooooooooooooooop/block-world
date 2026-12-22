# 开发状态（2026-12-22 `status:snapshot` 一手实测快照）

> [!IMPORTANT]
> **唯一只读实时状态探针**：`cd 方块长沙 && npm run status:snapshot`（离线用 `cd 方块长沙 && npm run status:snapshot -- --offline --json`）。任何状态判断、发版复核与会话交接**必须先跑此探针**，不再凭记忆拼接文档。
>
> **现行产品基准（2026-12-14 纠偏定稿）**：唯一执行基准为 [方块长沙-生活沙盒与经济版本计划-20261214.md](./方块长沙-生活沙盒与经济版本计划-20261214.md)（核心：**去线性说教、去游客拍照收尾、以「挣钱—消费—整活」单货币 1:1 现实物价经济与平行敞开生活玩法为主轴**；新增 `PointLight` 必须为 `0`）。
>
> **常驻自动发版约定（2026-12-17 授权）**：用户已在线程 [全力完善项目细节](t3-thread://v2/18bc6fb8-8d99-492b-b89b-b09cd8941a90/bbe231fe-9c07-4cb2-8a5b-84d932ce5d89) 明确授权「**以后每完成一个版本审核完就自动发布**」。每版过门禁与审查后自动发布至 `https://play.wurank.top/` 并核验线上回执。

---

## 一、 线上与仓库实时快照（2026-12-22 `status:snapshot` 一手实测）

> 本节数据为 **2026-12-22T06:00:59.883Z（北京时间 14:00:59）** 在 `方块长沙/` 下实跑 `npm run status:snapshot -- --json` 取得的回执；实时值仍以该探针最新输出为准。2026-12-21 R201（`480bb738`）线上终验作为历史记录保留于第二节与 [其他.md](台账/其他.md#r201-v33v34-首帧-346ms-达标零懒加载泄漏与公网终验2026-12-21)；2026-12-22 本地提交明细与并行开发未提交工作树见下节「一·B」。

| 维度 | 2026-12-22 实测值 | 说明 |
| --- | --- | --- |
| **线上前端 (`https://play.wurank.top/`)** | `8a669cd8`（`ok: true`, `status: 200`, `version: 0.1.0`, `dirty: false`） | 实测前端 `build-info.json` commit 为 `8a669cd89ad30f03353d83e9db2f8e2b75481ae8`，与本地 `HEAD` 一致 |
| **线上账号服 (`/v1/health`)** | `ok: true`, `status: 200`, `commit: 8a669cd8...`, `protocolVersion: 1` | 与前端同基线 |
| **线上城市服 (`/health`)** | `ok: true`, `status: 200`, `commit: 8a669cd8...`, `protocolVersion: 2` | 与前端同基线 |
| **本地 `main`（唯一发版/开发真源）** | 分支 `main`，`HEAD = 8a669cd89ad30f03353d83e9db2f8e2b75481ae8` | 已含 2026-12-22 R0/R2–R9 本地提交；`localBuildInfo`：`exists: true`、`commit: 8a669cd8...`、`version: 0.1.0`、`dirty: false`、`builtAt: 2026-12-22T03:01:59.775Z`、`target: public`、`rawSourceVerified: true` |
| **远端 `origin/main`** | 与本地 `main` 同步（`ahead: 0, behind: 0`） | 已同步（`status:snapshot` 实测） |
| **远端 `origin/wave7-aesthetic-release`** | 相对本地 `ahead: 71, behind: 0` | 历史/专项分支快照，**不作为现行发版真源** |
| **远端 `origin/gh-pages`** | 相对本地 `ahead: 369, behind: 4` | 历史快照分支，**不作为现行发版真源** |
| **运行时画质默认档案** | `next-gen4-preview`（`artProfile.aligned: true`） | `src/art-profile.mjs:1`（`DEFAULT_ART_PROFILE_ID`）与 `src/world.mjs:1264` 统一为 `'next-gen4-preview'`（`0cae40f7`），`'legacy-gen1'` / `'route-b-2024'` 冻结参数完整保留 |
| **仓库卫生与漂移** | `git.hasNul: false`、`git.hasReferences: false`、`driftFlags: []` | 0 字节 `nul` 与 `references/` 跟踪问题均已清理（`e1dfd488` 忽略 `references/`，目录保留）；**注意**：工作树仍有并行开发产生的未提交源码/测试变更，见「一·B」 |

### 分支真源与工作区卫生口径（2026-12-22 `status:snapshot` 实测）

- **分支真源**：当前发版与开发真源为**本地 `main`**（`8a669cd8`），`origin/main` 已实测 `ahead: 0, behind: 0`（严禁 `git push --force`）。`origin/gh-pages`（`ahead: 369, behind: 4`）与 `origin/wave7-aesthetic-release`（`ahead: 71, behind: 0`）为历史/专项快照，不作为现行发版真源。
- **工作区卫生**：`git.hasNul=false`、`git.hasReferences=false`、`driftFlags=[]`、`localBuildInfo.dirty=false`（构建产物基于干净提交 `8a669cd8` 生成）；但**工作树本身不干净**——并行开发仍有已修改已跟踪文件与未跟踪 `r10-*` 测试，详见「一·B」，不得沿用 2026-12-21「工作区干净」口径。
- **后端部署架构与 `commit` 注入（三层口径）**：
  - **生产运行时真实架构（`systemd` + `nginx`，非 Docker）**：主机 `129.146.35.57` 无 Docker，运行 `block-world-account.service`、`block-world-city.service` 与 `nginx.service`（`WorkingDirectory=/opt/block-world`，前端静态目录 `/var/www/block-world`）。**2026-12-22 `status:snapshot` 实测三端（前端/账号服/城市服）对齐 `8a669cd89ad30f03353d83e9db2f8e2b75481ae8`（`driftFlags: []`）**，即线上已包含 R8.1（`49041a18`）与 R9（`8a669cd8`）构建（`dirty: false`）。
  - **Docker Compose 静态模板（`deploy/Dockerfile`、`deploy/compose.yaml`）**：`account`/`city-official`/`city` 三服务显式 `target`、`build.args` 与 `environment.BLOCK_WORLD_COMMIT` 已完成**静态配置层（L1）**接入及合并字段/端口契约单测（`edda612b`）；**Docker 镜像构建层（L2）**本机未实测（当前生产未使用 Docker）。
- **`art-profile` 漂移策略**：`src/art-profile.mjs:1`（`DEFAULT_ART_PROFILE_ID`）与 `src/world.mjs:1264` 已于 `0cae40f7` 统一为 `'next-gen4-preview'`（`aligned: true`），`'legacy-gen1'` 与 `'route-b-2024'` 冻结档案保留不变。

---

## 一·B、 2026-12-22 本地提交与工作树状态（本地 Git 核实 + `status:snapshot` 实测）

- **核实时 HEAD**：`main` 分支 `8a669cd89ad30f03353d83e9db2f8e2b75481ae8`（`feat(r9): complete R9 six-pack upgrade and minor review polish`，2026-12-22 11:01）。`480bb738`（V3.4 / R201 线上终验基线）之后先有 `ecec38b0`（2026-12-21 22:23 `docs(status)` R201 收口），随后为下列 2026-12-22 本地提交：
  - `e02d54a2`（02:21）`fix(r0)`：冷启动首帧、大地图首开与缩放对比度、手机背包 Esc 锁死及时间/跑腿/移动端布局。提交正文记录：定向 5 组单测 `23/23`、`architecture-guard` OK（`checkedFiles=376`，`pointLights=0/0`）、`build` 515 分块、`repo-guard --all` OK（`checked=19500`、`baseline=478`）。
  - `7633c0f9`（03:23）`feat(r2)`：配送定位、手机返回/设置、共享出行空态、触控提示与阴影/道路质量。提交正文记录：定向 `72/72`、`architecture-guard` OK（`checkedFiles=376`）、`build` 515 分块、`repo-guard --all` OK（`checked=19502`）。
  - `b4257ca7`（04:21）`feat(r3)`：WP1–WP7 世界流式加载、触控 HUD、配送、室内与车行升级。提交正文记录：定向 `73/73`、`build` 515 分块、`pointLights=0/0`。
  - `2e5db545`（04:32）`chore`：刷新 R3 bundle 哈希（`globalThis.__BW_BUNDLE_REV__ = 'r3-2'`，仅构建缓存规避，无玩法改动）。
  - `57ce74a7`（05:07）`feat(r4)`：快速入场调度、贴地出生、共享停放点定位与发版加固。提交正文记录：R4 9 文件 `45/45`、`architecture-guard` OK、`build` 515 分块、`repo-guard --all` OK（`checked=19507`）。
  - `302f3d9a`（05:39）`fix(world,app)`（R4.5）：出生块水合与屋冠批次释放热修复。提交正文记录：`45/45`、`build` 通过、`repo-guard --all` 退出 0。
  - `6240d21a`（06:04）`feat(r5)`：入场加载、居民草稿与附近交互引导。提交正文记录：`40/40`、`build` 515 分块、`pointLights=0/0`、`repo-guard` OK（`checked=19512`）。
  - `22f025b8`（06:26）`feat(r6)`：手机布局优化、扫车方向引导与审查收口。提交正文记录：R6 6 组 `32/32`、`architecture-guard` OK、`build` 515 分块、`repo-guard --all` OK。
  - `5278a9fd`（07:11）`feat(r7)`：老存档秒进加载遮罩、街巷取车拾取与租车面板刷新。提交正文记录：R7 定向 14 文件 `106/106`（36.4s）、`architecture-guard` OK（`checkedFiles=378`）、`build` 515 分块、`repo-guard --all` OK（`checked=19517`）。
  - `c806a82e`（08:08）`feat(r8)`：入口、世界前景、HUD、茶饮门店与布局升级。提交正文记录：定向 `71/71`、`architecture-guard` OK（`checkedFiles=380`）、`build` 515 分块、`repo-guard --all` OK（`checked=19520`）。
  - `49041a18`（08:54）`fix(r8.1)`：目的地就绪与出生水合热修复。提交正文记录：定向 `35/35`、`architecture-guard` 通过（`pointLights=0/0`）；并注明「待洁净公网构建（`node scripts/build.mjs --target public`）」。
  - `8a669cd8`（11:01）`feat(r9)`：R9 六件套升级与次要审查打磨。提交正文记录：R9 6 组 `39/39`、`architecture-guard` OK（`checkedFiles=380`，`pointLights=0/0`，`warnings=0`）；并注明「Public build: pending clean post-commit build」。
  - 补充：`git log` 中未见独立标识为 `R1` 的提交，勿将上述序列补写为存在 R1 提交。
- **口径说明**：以上单测数、分块数、守卫 `checked` 数均为**各提交正文记录**，本工单未在共享工作树重跑（`npm run verify`/`npm test`/`npm run build` 会写构建产物，按工单禁止）。**线上与远端已由 2026-12-22T06:00:59.883Z `status:snapshot -- --json` 一手实测补证**：`play.wurank.top` 前端 `build-info.json`、账号服 `/v1/health`、城市服 `/health` 三端均返回 `ok: true / status: 200` 且 `commit` 全部对齐 `8a669cd89ad30f03353d83e9db2f8e2b75481ae8`（`dirty: false`，`driftFlags: []`），`origin/main` 为 `ahead: 0, behind: 0`；因此线上已含 R8.1/R9 提交构建，R8.1/R9 提交正文中「待洁净公网构建」的尾巴已消除。全量 `npm test`/`npm run verify` 仍未在洁净 HEAD 上重跑，不虚报全量测试数。
- **未提交工作树（并行开发，保护不动）**：**开工核实时（本轮改文档前）**有 31 个已修改已跟踪文件（`方块长沙/src/*.mjs` 与 `方块长沙/tests/*.test.mjs` 等）及 5 个未跟踪测试文件 `方块长沙/tests/r10-a/b/c/e/f.test.mjs`，当时无已修改 Markdown；本轮只改文档期间并行开发仍在继续增改（精确状态以 `git status` 为准）。工作树**不干净**，不得沿用 2026-12-21「工作区干净」口径；`status:snapshot` 的 `localBuildInfo.dirty: false` 与 `live.buildInfo.dirty: false` 描述的是已构建的 `8a669cd8` 产物，不代表当前工作树干净。
- **本轮性质**：仅做文档回填与验收回执记录，不提交、不推送、不部署、不修改源码/测试/配置/构建产物；`unit_tests_pass` 与 `real_env_verified` 见工单回报，不以历史提交记录充作本轮通过。

---

## 二、 2026-12-21 历史进度总览（已合入 / 已上线；截至 R201 `480bb738`）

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

1. **Docker Compose 镜像构建层（L2）**（2026-12-21 口径）：本机未实测（当前生产为 `systemd` + `nginx`；`/opt/block-world/server/account/` 2 处小改动已于 R198 同步上线）。
2. **软件 WebGL 吞吐限制**（2026-12-21 口径）：SwiftShader 软件 WebGL 下 `browser-scooter` 仍受软件渲染吞吐限制超时；RTX 5080 原生 WebGL2 已实测通过（1m24s，0 控制台/页面错误）。
3. **公网冷加载与流式观测备注（基于 `480bb738` 线上 RTX 5080 终验，2026-12-21）**：V3.3/V3.4 已将首帧长任务压至 `postReadyMaxLongTaskMs = 346 ms`（`< 500 ms` PASS，较 V3 `6846 ms` 降幅 `94.9%`）；公网冷加载 `13.56s` 中跨洋 TTFB `1.53s` + DCL `3.27s`，且五一 `4.02s` 进场后 `4.5s` 截屏时近景网格仍在公网流式加载中。
4. **2026-12-22 本地提交后的实测与待办**：
   - ✅ 已实测消除：2026-12-22T06:00:59.883Z `npm run status:snapshot -- --json` 回执显示 `play.wurank.top` 三端（前端 `build-info`、账号服 `/v1/health`、城市服 `/health`）全部对齐 HEAD `8a669cd89ad30f03353d83e9db2f8e2b75481ae8`（`ok: true`、`status: 200`、`dirty: false`、`driftFlags: []`），`origin/main` 同步（`ahead: 0, behind: 0`），`origin/gh-pages` `ahead: 369 / behind: 4`，`origin/wave7-aesthetic-release` `ahead: 71 / behind: 0`，`git.hasNul=false`、`git.hasReferences=false`，`artProfile.aligned=true`，`localBuildInfo` 为 `commit: 8a669cd8`、`builtAt: 2026-12-22T03:01:59.775Z`、`target: public`、`rawSourceVerified: true`。
   - ① 仍未在洁净状态对 HEAD `8a669cd8` 执行全量 `npm run verify`（架构守卫 + 全量 `npm test` + `build` + `repo-guard --all` + `perf:contract`），R0–R9 仅见各提交正文的定向/部分门禁记录；本轮不虚报全量测试数。
   - ② 工作树仍存在并行开发产生的已修改源码/测试与未跟踪 `r10-*` 测试（开工核实至少 31 个已修改已跟踪文件与 5 个未跟踪 `r10-*` 测试，之后继续变化），不属于已提交状态，也不属于线上 `8a669cd8` 构建。
   - ③ 源码只读核对发现共享出行当前 `app.mjs` 仅直接启动 `shared-ebike`，`shared-bike`/`shared-car` 仅有报价表、UI 与单测契约，且分段计费与产品「按小时计费」目标待对齐（详见[经济计划对账注记](./方块长沙-生活沙盒与经济版本计划-20261214.md)）。
   - ④ 旧惯性靶点中 `story-quests.mjs`/`photo-scoring` 仍有兼容引用，待行为复验（见同文档第五节对账表）。

---

## 四、 已废止 / 历史冻结（勿与现行状态混淆）

- **已废止方向**：R190（2026-12-03）盲评遗留的“10 分钟具名 NPC 委托链 + 摄影玩法化 + 路线终点演出”，以及 Stage 17“无玩法世界”旧定位；原 R193（`2323ba07`）剧情任务与摄影评分奖励亦已退出产品验收口径。
- **已冻结台账与局限**：原 [探图与改进台账.md](./探图与改进台账.md) 已冻结（新条目统一写入 [台账/索引.md](./台账/索引.md) 对应主题文件）；R186（20 组隔离试筛净空数学不可行证书）为已知局限。
- **历史文档**：早期提交、阶段验收与性能剖析见 [开发状态历史](archive/development-status-history.md)；公开部署流程见 [内测网站部署与验收指南](内测网站部署与验收指南.md)；拆分前后路径对照、冻结台账与归档原件见 [历史资料阅读导航](历史资料阅读导航.md)。
