# R171 净空审计复现

基线为 R170 `5c5fb639` 的生产目录：18,679 条拓扑采样（含原目录中的重复采样实例），16,020 条通过。R167 的 17,815 条是历史快照。下列命令均从 `方块长沙/` 执行。

```powershell
# 只读：全量分组写至 stdout；可用 --top 12 缩短详细列表
python -X utf8 ../研究资料/artifacts/clearance-r171/audit.py
# 用导出的 R170 目录逐项对照（至少要有 bridge-elevations.json）
python -X utf8 ../研究资料/artifacts/clearance-r171/audit.py --baseline <R170数据目录>/bridge-elevations.json --top 12
```

上跨按来源名称聚合、同名道路保留各自的 OSM way 对明细。缺高按 `requiredDeckY − adoptedDeckY` 分档；原因按估算桥底相对下层参考面的垂差分为桥底在参考面以下、人物头顶余量不足、仅模型净空包络不足。分类依据是拓扑剖面，不能代替实体碰撞检查。方向按 OSM 单行限制统计，实体测试才检查两个扫掠方向。公共核心判定以采样位置是否落入已编译公共步行面或已制图公园／花园面为准；分块在场字段表示该块是否供应该来源道路，不保证该采样点正好落在其可见路面上。

### 隔离复验

`probe.py <R170数据目录>` 从基线分块和原目录插值做局部试算，正式数据采用下列唯一一次隔离重编。`verify_stage.py` 以仍装载 R170 地理产物且已更新 R171 道路配置的工作区为基线，逐项比较后才允许 `--apply`；建构前完成暂存对照，正式构建会重建 `dist`。

```powershell
python -X utf8 scripts/prepare_data.py --skip-extract --no-fetch-dem --production-boundary data/urban-boundary.geojson --output-dir dist/r171
python -X utf8 ../研究资料/artifacts/clearance-r171/verify_stage.py dist/r171 --apply
python -X utf8 scripts/compile_scenic_routes.py --artifact-dir dist/r171/scenic-routes
python -X utf8 scripts/compile_scenic_architecture.py
```

[落盘证据](verification.json)含基线及候选目录摘要、逐项净增长、受影响道路／分块及路网接点。滨河路全宽扩展包络对照可将 R170 `3_-1.json` 放到暂存目录，通过环境变量 `R171_BASELINE_TILE` 指向该分块，再运行 `node --test tests/yuanda-underpass.test.mjs`。4.5 米扩展包络的 196 个扫掠方向中，失败从 112 个降到 70 个，原通过项无新增阻挡；正常人物同一组扫掠全部通过。4.5 米为游戏重建模型要求，不能当成现实车辆净高认证。
