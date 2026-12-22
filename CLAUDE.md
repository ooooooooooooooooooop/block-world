# 方块世界（Block World）工作区导航与工程规范

请直接遵循同目录下的 [AGENTS.md](./AGENTS.md) 规范（工程代码位于 `方块长沙/`，研究台账与诚实契约位于 `研究资料/docs/`，提交前必跑 `cd 方块长沙 && npm run verify` 并严禁暂存 >50MB 原始地理文件）。

在 `方块长沙/` 运行 `npm test`，实际调用 `node scripts/test-timing.mjs all`；并发数由脚本动态计算（上限 23，不固定为 3）。用例数以 `npm test` 实时输出为准。
