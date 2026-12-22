# 欢迎一起共建《方块世界》

我们希望把改进汇到大家都能玩的世界里。修一个路口、做一款车、跑一晚社区服，都能成为下一次共创的起点。欢迎试验、派生和自建。通用改进欢迎带回上游，城市特色可以留在自己的城市包里。

## 1. 五分钟跑起来

安装 Git 和 Node.js 24，进入克隆目录后执行以下命令。首次安装和完整测试的耗时取决于网络与机器。

```sh
cd 方块长沙
npm install
npm run dev
```

打开 `http://127.0.0.1:4173`。若使用公开导出仓，优先运行下方列出的可独立复验定向命令；若在包含原始素材的内部全仓开发，可另开终端运行 `npm run verify`（唯一完整验收入口，依次含架构守卫、`npm test`、构建、仓库守卫 `--all` 与性能契约）。选一个自己碰到的问题开 PR，写清场景和复现步骤即可。

公开导出仓随附合成城市样例和定向测试。依赖内部来源材料、历史验收快照或未授权素材的旧用例，需要在项目内部检出中运行。公开仓先运行下列可独立复验的命令。

```sh
node --test tests/three-layer-arch.test.mjs tests/perf-contract.test.mjs tests/world-api-snapshot.test.mjs
npm run city:check -- --all
npm run assets:inheritance
```

## 2. 给所有城市加一件公共素材

在 `方块长沙/shared-assets/catalog.json` 参考同类条目添加载具、穿搭或公共构件。用稳定 ID，填写来源和素材授权，并用 `src/city-context.mjs` 的 `encodeCityAssetContent` 序列化 `content` 后更新 `sha256` 与 `bytes`。地方涂装与贴字在城市包内按同一 ID 覆写。共享内容更新一次，引用该条目的城市就会继承。

```sh
npm run assets:inheritance
npm run city:check -- --all
```

PR 附一个游戏内截图或操作回执、适用城市及许可依据。共享继承校验覆盖长沙与合成城的标准轮胎、底盘和地方外观覆写，新增素材的游戏内效果由对应 PR 补充验证。

## 3. 从模板共创新城市

```sh
npm run city:new -- --id chengdu --name 方块成都
npm run city:check -- --all
```

在 `cities/chengdu/` 从合成样例开始，维护 `manifest.json`、`sources.json` 和 `LICENSES.json`，按清单声明城市文件和地方覆写。估算数据保留估算标记。脚手架生成的仍是合成城市。当前静态构建只内置长沙与合成 `demo` 的选择映射，新城加入网页选城还需配套接入与实际验收。

## 4. 起一个社区分服，一起试玩法

在 `方块长沙/` 安装 Docker Engine 和 Compose 后启动。默认监听本机开发用 TLS，公开使用时先配置域名、TLS 和前端来源。

```sh
docker compose -f deploy/compose.yaml --profile community up -d
```

设置 `ENABLED_CITIES=changsha` 启动单城，或用 `ENABLED_CITIES=changsha,demo` 启动多城。对外地址形如 `wss://community.example.com/city`，部署、验票公钥及自检见 [内测网站部署与验收指南](研究资料/docs/内测网站部署与验收指南.md)。

欢迎把社区服遇到的复现步骤、修复或通用玩法发成 PR。一主题一提交，说明玩家如何触发、涉及城市、数据或素材的来源与授权，附本轮 `npm test` 摘要和 `npm run build` 结果。源数据、玩家档案、邀请码、访问日志和密钥留在各自的存储里。
