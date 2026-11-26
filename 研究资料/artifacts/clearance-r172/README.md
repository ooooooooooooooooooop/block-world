# R172 湘浦路绿道下穿复现

以 R171 发布目录为基线。按 [R171 审计](../clearance-r171/README.md) 筛选已制图公园或花园样本：洋湖大道两幅下方的服务路合计 15 条，仅不足重建包络；本轮选取对步行影响更直接的长沙绿道下穿湘浦路两幅桥板的 10 条。两个上跨共用一个纵剖面，采样均落入 `relation/15867482` 的 `-6_8` 分块。两幅桥面和四条原生接线进行隔离估算，绿道路面沿用原数据。

从 `方块长沙/` 执行（独立重编一次，资产安装前保留 R171 基线用于扫掠对照）：

```powershell
python -B -X utf8 scripts/prepare_data.py --skip-extract --no-fetch-dem --production-boundary data/urban-boundary.geojson --output-dir dist/r172
$env:R172_STAGE = 'dist/r172'; $env:R172_BASELINE_DIR = 'data'
node --test tests/xiangpu-greenway-underpass.test.mjs
Remove-Item Env:R172_STAGE, Env:R172_BASELINE_DIR
python -B -X utf8 ../研究资料/artifacts/clearance-r171/verify_stage.py dist/r172 --binding xiangpu-greenway-underpass --predecessor ../研究资料/artifacts/clearance-r171/verification.json --report ../研究资料/artifacts/clearance-r172/verification.json --apply
python -B -X utf8 scripts/compile_scenic_routes.py --artifact-dir dist/r172/scenic-routes
python -B -X utf8 scripts/compile_scenic_architecture.py
```

[隔离验证证据](verification.json)记录逐条净空变化、分块与路网差异，以及基线和候选目录哈希。高度为游戏重建估算。
