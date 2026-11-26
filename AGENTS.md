# 方块世界（Block World）工作区导航与工程规范

## 1. 目录结构（双目录分离）
- **`方块长沙/`**：核心游戏工程代码（Three.js + Node.js ESM）。**所有开发、测试、构建命令均在此子目录内执行。**
- **`研究资料/`**：PRD、总计划、探图台账（`研究资料/docs/探图与改进台账.md`）、工程契约（`研究资料/docs/development-contract.md`）与历史验证报告。

## 2. 必跑验证命令（在 `方块长沙/` 下执行）
- 单元测试：`cd 方块长沙 && npm test`（执行 `node --test tests/*.test.mjs`）
- 构建与资产校验：`cd 方块长沙 && npm run build`（含 `check-building-assets.mjs` 与 `build.mjs`）
- 本地开发服务：`cd 方块长沙 && npm run dev`（默认监听 `http://127.0.0.1:4173`）

## 3. 项目硬红线
- **诚实工程契约**：严格遵守 `研究资料/docs/development-contract.md`，严禁伪造未测绘 GPS 坐标，严禁将估算数据标记为实测。
- **Git 大文件防入库**：`方块长沙/data/raw/` 等目录下存在 >50MB 乃至 >100MB 的原始地理数据（如 `*.tif`），执行 `git add` / `git commit` 前必须先查 `git status`，严禁将大体积二进制原始文件或构建垃圾提交入库。
- **台账同步**：若任务要求更新探图/改进记录，按既有格式追加至 `研究资料/docs/探图与改进台账.md`。
