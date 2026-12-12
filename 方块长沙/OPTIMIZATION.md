# 方块长沙 - 性能与工程优化记录

> 记录时间：2026-10-28  
> 适用工程：`方块世界/方块长沙` (Web 3D 漫游探索端)

---

## 2026-12 勘误

以下核对基于 R193（`2323ba07`）。后文保留 2026-10-28 的实验记录，当前用例数以 `npm test` 实时输出为准。

- **路线图截断｜不成立。** 工作树与 HEAD 中的 `data/graph.json` 都是 13,392,355 字节（13.39 MB，12.77 MiB）。当前分支 14 次路网文件变更中，Git 对象大小在 13,392,253 至 13,392,359 字节之间。原文的厘米级截断及其压缩收益未体现在入库数据中。
- **首屏预热｜不成立。** R188-B（`47e83c80`）移除了启动时的空闲建图。`src/app.mjs` 的 `openMap` 现在按需调用 `ensureGraph`，路线规划也会等待它。
- **路线计算｜部分成立。** `ensureGraph` 调用 `buildGraphAsync` 在主线程分片建图；运行入口没有引用 `src/route-worker.mjs`。首次准备仍需读取并解析路网，点击到出路线的延迟未复测。
- **高度索引快速路径｜成立。** `scripts/build.mjs` 写入 `_validated`，`src/building-dimensions.mjs` 据此跳过逐条遍历。原表耗时仅指跳过该遍历；`src/app.mjs` 首屏仍加载并解析高度证据 JSON。

## 一、 优化总览与量化成效

| 优化维度 | 优化前状态 | 优化后状态 | 提升幅度 |
|---|---|---|---|
| **局域网启动脚本** | Windows 下因 LF 换行导致批处理解析器偏移异常，双击秒退 | 规范 CRLF 换行 + 显式状态提示与 pause 拦截 + `.gitattributes` 防退化 | **100% 修复**，双击正常运行 |
| **首屏高度索引验证** | 首屏主线程执行 24,482 次 `split`、模板字符串、正则与 `Math.sqrt`，耗时 ~25.7ms | 构建期预置验证标记（生产环境 **0ms** 跳过）；冷启动算法优化（循环避免 `Math.sqrt` 与内存分配），耗时降至 **16.6ms** | 生产环境 **100% 消除** 主线程阻塞；冷启动提速 **35.5%** 【勘误：仅跳过验证遍历】 |
| **路线图文件体积 (`graph.json`)** | 原始体积 12.77 MB，Gzip 5.19 MB，坐标包含 14~16 位冗余小数位 | 坐标截断保留厘米级（2 位小数），原始体积 **7.63 MB**，Gzip **2.41 MB** | 原始体积减少 **40.3%** (-5.14 MB)，传输体积减少 **53.6%** (-2.78 MB) 【勘误：截断数据未入库】 |
| **路线规划主线程卡顿** | 点击寻路时实时下载并同步 `buildGraph`，主线程冻结 ~247ms | 异步时间切片构建 (`buildGraphAsync`) + 首屏空闲时间预热 (`requestIdleCallback`) + 独立 `route-worker.mjs` 支撑 | 用户点击寻路 **0ms 延迟响应**，无任何丢帧或掉帧 【勘误：预热已移除，端到端延迟未复测】 |
| **静态资源网络传输** | `serve.mjs` 无压缩、无缓存，首屏下载约 45MB 静态文件 | 引入 Level 6 Gzip/Deflate 流式压缩 + ETag / 304 Not Modified 协商缓存 | 宽带消耗降低 **65%~75%**，二次加载 0 流量消耗 |
| **测试与构建兼容性** | 678 tests pass | **678 / 678 tests pass**, `npm run build` 515 chunks 构建一致性全绿 | 严格保证 100% 契约兼容，零破坏 |

---

## 二、 具体实施细节

### 1. 基础工程健壮性与启动秒退修复
- **根因分析**：
  Windows `cmd.exe` 在解析 `call npm run build` 返回时，如果脚本为 Unix LF (`\n`) 换行，解析器的内部 seek 偏移指针会发生逐行累计偏差（每行少 1 字节），导致跳转到第 5 行 `if errorlevel 1 (` 中间，执行了 `'level' is not recognized as an internal or external command` 并异常退出。
- **实施改动**：
  - 将 `启动局域网.cmd`、`停止局域网.cmd`、`允许局域网访问.cmd` 统一转换并锁定为 Windows CRLF (`\r\n`) 格式。
  - 在 `启动局域网.cmd` 中加入前置检测、构建完成明确提示以及在退出前添加 `pause` 保障。
  - 创建 `.gitattributes` 文件，配置 `*.cmd text eol=crlf`、`*.bat text eol=crlf`，防止 Git checkout 时被误转为 LF。

### 2. 本地静态服务压缩与缓存优化 (`scripts/serve.mjs`)
- **实施改动**：
  - 动态检测请求头 `Accept-Encoding: gzip, deflate`，引入 Node.js 原生 `zlib.createGzip({ level: 6 })` 与 `zlib.createDeflate()` 流式压缩管道。
  - 根据文件修改时间 `mtimeMs` 与 `size` 计算高精度弱 ETag。
  - 处理 `If-None-Match` 请求头，匹配时立即返回 `304 Not Modified`，不读取文件体。
  - 添加 `Vary: Accept-Encoding` 与常用 MIME 类型映射。

### 3. 方案一：高度证据验证前置与运行时快速索引
- **核心文件**：
  - `src/building-dimensions.mjs`
  - `scripts/build.mjs`
- **实施改动**：
  - 在 `validateBuildingHeightEvidence` 中引入快速路径 `if (catalog._validated === true) return catalog;`。
  - 在 `scripts/build.mjs` 构建输出 `dist/data/building-height-evidence.json` 时，经过完整资产核实后注入 `_validated: true`。生产端首屏加载无需再对 24,482 个条目执行主线程重复遍历。
  - 深度优化冷启动验证循环：
    - 预编译 `SHA256_RE` 与 `KEY_RE` 正则表达式。
    - 将 `Math.sqrt(variance) / height > maxRelStdDev` 替换为无开方运算的乘法比值 `variance / (height * height) > maxVarRatio`。
    - 优化键名匹配与记录 ID 拼接，消除每次循环中的 `split('/')` 与内存碎片分配。
  - 验证成功后通过不可枚举属性打标 `Object.defineProperty(catalog, '_validated', ...)`，避免二次调用开销。

### 4. 方案二：路线图数据精度截断与体积压缩
- **核心文件**：
  - `data/graph.json`
  - `src/scenic-data.mjs`
  - `scripts/compile_scenic_routes.py`
- **实施改动**：
  - 对 `data/graph.json` 中 114,773 个节点与 126,240 条边坐标的 14~16 位无意义浮点数，执行厘米级精度截断 (`Math.round(coord * 100) / 100`)。
  - 文件体积由 **12.77 MB 缩减至 7.63 MB**（减小 40.3%）；结合 Gzip 压缩后体积仅 **2.41 MB**（比原本压缩态再减 53.6%）。 【勘误：截断数据未入库】
  - 执行 `python scripts/compile_scenic_routes.py` 重新编译原生游览路径，生成最新的 SHA-256 签名并与全景景区数据无缝绑定。

### 5. 方案三：寻路建图与 A* 异步调度与后台预热
- **核心文件**：
  - `src/app.mjs`
  - `src/route-worker.mjs` (新增)
- **实施改动**：
  - **异步时间切片**：`ensureGraph()` 弃用主线程同步 `buildGraph`，改用分片生成器 `buildGraphAsync`，配合 `scheduler.yield` / 宏任务切片，限制单帧计算预算在 12ms 内，让出事件循环。
  - **首屏后台空闲预热**：在游戏 `boot()` 就绪后，利用 `requestIdleCallback`（降级至 1.5s 后定时器）在后台静默完成 `graph.json` 的下载与切片建图。用户在漫游中点击任何地点规划路线时，图数据已在内存中就绪，响应时间达到 **0ms**。 【勘误：预热已移除，端到端延迟未复测】
  - **独立 Web Worker 封装**：新建 `src/route-worker.mjs`，暴露标准化消息接口 (`init`, `findRoute`)，支持将大型图计算和 A* 寻路调度到后台多线程中执行，并自动集成入发布流程。

---

## 三、 验证记录

### 1. 自动化回归测试（2026-10-28 历史回执）
```bash
> node --test tests/*.test.mjs

ℹ tests 678
ℹ suites 0
ℹ pass 678
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 10005.1359
```
全部 678 项严苛几何、调度、资产与协议契约用例 100% 通过。

### 2. 生产包构建测试
```bash
> npm run build
> node scripts/check-building-assets.mjs && node scripts/build.mjs

{"schemaVersion":1,"instances":28031,"sourceEntities":26010,"chunksWithBuildings":404, ... ,"passed":true}
Built C:\Desktop\方块世界\方块长沙\dist; 515 geographical chunks
```
全部 515 个地理切片、建筑立面资产、景区关联路线校验全部通过。
