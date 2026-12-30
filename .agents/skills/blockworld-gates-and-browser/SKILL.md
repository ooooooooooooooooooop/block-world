---
name: blockworld-gates-and-browser
description: Use when writing or running Playwright browser probes, running fast-gate/probe-policy, or triaging guard/gate/preflight alerts and false positives in Block World (方块长沙).
---

# Block World 浏览器探针、门禁策略与反假阳性排障指南

> **快速执行提示**：本技能规则已与源码（`run-browser-tests.mjs`、`probe-policy.py`、`repo-guard.mjs`、`gate_diagnostics.py`、`dispatch-check.mjs`、`fast-gate.py`）对账。编写探针或排障时**无需先通读 2,000+ 行的 `r16.py` / `r17.py` 或多份长脚本**，直接按本指南编写并用 `probe-policy.py --mode enforce` 实测校验，或直接给出排障结论即可。

## 1. Playwright 启动与依赖解析（避免 `Cannot find module 'playwright'` / `Executable doesn't exist`）
- **Node 侧为什么不能直接 `require('playwright')`**：
  - `方块长沙/package.json` 刻意未将 `playwright` 列为直接依赖（保持轻依赖与离线包体积）。
  - `npm run test:browser`（`scripts/run-browser-tests.mjs`）通过 `resolvePlaywrightPath()` 自动按优先级解析 Playwright：
    1. 环境变量 `PLAYWRIGHT_PATH`
    2. 本机 npm 缓存 `_npx/*/node_modules/playwright`
    3. 本机已安装 IDE（Antigravity IDE 等）内置 `resources/app/node_modules/playwright`
- **Python 探针（`scripts/gates/*.py`、`scripts/r20-entry-probe.py` 等）**：
  - 使用系统 Python `playwright.sync_api`，启动 Chromium 时**必须传 `channel="msedge"`**（复用本机系统 Edge，避免报 `Executable doesn't exist at ...\ms-playwright\...`）。
  - 正式性能/真机帧率验收需硬件 WebGL/D3D11（`--use-gl=angle --use-angle=d3d11`），SwiftShader 软件渲染结果不可冒充真机性能。

## 2. 欢迎页 → 角色定制页「默认直接进城」入口门控
- 点击首页入口按钮（`#start-button`）后，首次会话**不会直接进入 3D 街景**，而是先进入角色定制页（包含「**默认直接进城**」和「下一步·办市民名片」两个按钮）。
- 浏览器探针在点击首页入口后，**必须显式检测并点击「默认直接进城」按钮**（例如用 Playwright 真实用户定位器 `page.get_by_role("button", name="默认直接进城").click()` 或可见按钮定位器），再等待 3D 世界就绪，切勿把停留在角色定制页误判为 60 秒进城卡死！

## 3. `scripts/guard/probe-policy.py --mode enforce` 红线（编写/修改 `scripts/gates/*.py` 必读）
静态 AST 守卫仅扫描 `scripts/gates/*.py`（不扫历史 `r11..r15`），在 `--mode enforce` 下**硬阻断以下 4 类违规**：
1. **`probe_food_order` 内禁止 `evaluate` / `evaluate_handle` 中的 JS `.click()`**（必须使用真实 Playwright 定位器交互，如 `locator.click()`）。
2. **`probe_food_order` 内禁止 `dispatchEvent(...)`**。
3. **`probe_food_order` 内禁止 `force=True`**（如 `locator.click(force=True)`）。
4. **禁止任何未在 `ALLOWLIST_SET_TEST_TIME` 精确登记的 `setTestTime(...)` 调用**（也禁止篡改次数、跨文件/跨函数移动或改变归一化代码；同时阻断目标插件 Python 语法错误）。

每次新增或编辑 `scripts/gates/*.py` 后，必在 `方块长沙/` 下执行：
```powershell
python -B scripts/guard/probe-policy.py --mode enforce
```
确认退出码 `0` 且 `violations=0`。

**最小合规探针骨架（直接复用，无需通读 `r16.py`）**：
```python
from playwright.sync_api import sync_playwright

def launch_edge(pw):
    return pw.chromium.launch(channel="msedge", headless=True, args=["--use-gl=angle", "--use-angle=d3d11"])

def probe_enter_city(page):
    page.locator("#start-button").click()
    # 首次进入会停在角色定制页，必须显式点击「默认直接进城」
    direct_btn = page.get_by_role("button", name="默认直接进城")
    if direct_btn.is_visible(timeout=5000):
        direct_btn.click()

def probe_food_order(page):
    # 只使用真实定位器点击，禁用 evaluate 内 .click()、dispatchEvent、force=True 与未登记 setTestTime
    page.locator("#food-order-button").click()
```

## 4. 四大高频门禁 / 守卫告警反假阳性排障表

| 现场现象 | 真风险还是假阳性？ | 精确根因 | 正确处置 |
|---|---|---|---|
| **1. 在 `方块长沙/` 跑 `repo-guard --all` 输出 `OK mode=all checked=0 baseline=0`** | **高危假绿（绕过守卫！）绝不能当仓库干净** | `方块长沙/.git` 存在嵌套无提交空仓库（如历史 T3 checkpoint 残留），旧版 `resolveRepoRoot` 停在空子仓导致 `git ls-files` 返回 0 个文件，整仓 R1/R2 被静默跳过 | `scripts/lib/git-root.mjs` 与新版 `repo-guard.mjs` 已自动跳过空嵌套 `.git` 并发出 `WARN nested-git`；现场仍应核查并清理误建的嵌套 `方块长沙/.git`，再重跑 `repo-guard --all` 确认 `checked` 为真实文件数 |
| **2. `gate_diagnostics.py` 故障快照报 16 个 `visible_overlay_ids` 且 `move_mode: null`、`coords: null`** | **历史探针假阳性 / 缺失采集（勿直接当遮挡证据）** | 旧版 `_JS_SNAPSHOT_PROBE` 直接按 `[role="dialog"], .overlay, .modal, [data-overlay]` 收集 `id`，未检查 `hidden`/隐藏祖先/`display:none`/`visibility:hidden`/`opacity:0`/零尺寸，把隐藏面板误报为可见遮罩；同时只读不存在的 `window.__gameState` 而未回退读取实时 `window.__game`（`world.getTravelState()` 等）导致游戏态全 `null` | 核实 `scripts/lib/gate_diagnostics.py` 已升级可见性过滤与 `window.__game` 回退；若分析旧版报告，不得将 `visible_overlay_ids` 当作遮挡证据，须结合实屏截图与 `window.__game` 只读状态复核 |
| **3. `npm run dispatch:prepare -- --manifest m.json` 返回退出码 `2`** | **非结构 FAIL，而是 `INVESTIGATE`（待调查）硬阻断** | 归属未知（`unknownOwnership: true`/`ownershipStatus: "unknown"`）、`ownershipChain` 缺失或 `<2`、或归属链文件/符号在源码中未找到（优先级高于退出码 `1` 的一般字段/写集/`callerRef` 错误） | **禁止发实现单**，立即先派只读调查确认入口→调用者→状态所有者的真实源码归属链后再重新 `dispatch:prepare` |
| **4. `npm run gate:run -- --profile r17 --only route_json_integrity --workers 1` 完成退出码 `1` 且无通行票** | **按设计预期的正常行为（不是环境故障）** | 门禁契约规定：任何 `--only` 局部运行**固定返回退出码 `1`、不签票**（仅完整内置 R17 可用 `--workers > 1` 并在独立审计全过后再同卷原子签票；`--diagnostic-reuse` 同样仅诊断、不签票） | 局部调试时查看输出 JSON 中 `route_json_integrity` 阶段 `passed: true` 即可；正式签票须跑完整内置门禁并通过 `gate:audit`（多故障退出码优先级 `2 > 3 > 1`） |
