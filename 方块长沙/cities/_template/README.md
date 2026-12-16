# 《方块世界》社区城市模板

从 `方块长沙/` 执行：

```sh
npm run city:new -- --id chengdu --name 方块成都
npm run city:check -- --id chengdu
```

把 `chengdu` 换成 `wuhan`、把城市名换成 `方块武汉` 即可创建另一个包。`--out <目录>` 让命令将新包写到指定城市根目录，`city:check` 使用相同参数检查临时包。目录已存在时，创建命令会退出。

复制后得到一个标记为 `demo: true` 的合成街区，包含路口、街巷、角铺、出租车，以及双方同意才参与的同乘和店铺协作声明。坐标以虚构原点为基准、单位为米，样例采用独立 CC0 1.0 许可。改为实景城市时，请用获许可的本地数据替换，记录坐标系和来源，估算项目在来源清单中填写依据。

- `manifest.json` 声明包版本、引擎 API、共享资产 ID 和联机目录。
- `demo-world.json` 的实体引用使用本包局部 ID。存档用 `cityId:localId` 区分城市。
- `overrides.json` 的 `assets` 按共享资产 ID 写地方差异。允许字段由共享目录声明。各 `variants` 只填该款式有差异的字段。
- 本地独有素材可在 `localAssets` 登记相对路径、`sourceId` 和 `license`。公共素材通过稳定 ID 引用，统一继承共享目录变更。
- 任何声明路径均使用包内相对路径，声明文件采用 JSON，不使用符号链接。

`parseEnabledCities` 默认为 `changsha`，接受 `changsha,demo` 或 `demo`。要在城市根目录创建可选的 `demo` 包，可运行 `npm run city:new -- --id demo --name 方块演示街区`。本阶段可通过 CLI 加载和校验演示内容，地图渲染与启动选城将在 W4 接线。
