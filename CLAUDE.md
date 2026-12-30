# 方块世界（Block World）工作区导航与工程规范

请直接遵循同目录下的 [AGENTS.md](./AGENTS.md) 规范（工程代码位于 `方块长沙/`，研究台账与诚实契约位于 `研究资料/docs/`，提交前必跑 `cd 方块长沙 && npm run verify` 并严禁暂存 >50MB 原始地理文件）。

## 快捷实操要点（均在 `方块长沙/` 子目录执行，勿在根目录运行 `npm`）
- **单测与并发**：`npm test` 调用 `node scripts/test-timing.mjs all`（`--help` 可查全量用法）；重档（`all`/`slow`/`timing`）按 `1.5 GiB/槽、上限 16` 动态计算并发，轻档（`fast`/`changed`）按 `0.5 GiB/槽、上限 20` 计算，可用 `TEST_CONCURRENCY` 覆写。
- **低 Token / 增量单测**：全量紧凑输出用 `npm run test:agent`（`all --compact`），按当前 Git 变更测受影响用例用 `npm run test:changed`。
- **隔离 Worktree 依赖**：新切 worktree 若缺 `方块长沙/node_modules`，执行 `npm run worktree:bootstrap`（CJK 安全 Node Junction，禁手敲中文 `cmd /c mklink /J`）。
- **只读预检与评测**：8 合 1 预检 `python -B scripts/ops/r20-preflight.py --repo ..`；机群失败回归评测 `npm run eval:fleet:tools` / `npm run eval:fleet`。
- **按需读取项目技能**（位于 `.claude/skills/` 与 `.agents/skills/`）：
  - `blockworld-workflow`：CWD、测试档位、worktree 引导、`dispatch:prepare` 单据完整字段与退出码 `0/1/2`
  - `blockworld-windows-shell`：PowerShell 5.1、UTF-8 BOM `.ps1` / 无 BOM JSON、避开 `/tmp` 与 GBK 编码坑
  - `blockworld-gates-and-browser`：Playwright / Edge 启动、欢迎页→角色定制页「默认直接进城」、`probe-policy`、门禁退出码与反假阳性排障
