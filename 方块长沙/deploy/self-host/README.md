# 自有 VPS 社区服 · Self-host a community

将完整的同版本「方块长沙」工程解包到 Linux VPS，在工程根目录打开 SSH 终端。准备 Docker Engine、Docker Compose v2（支持 `up --wait`）、Bash、OpenSSL、curl、getent、flock 和 ss。将域名 A/AAAA 记录指向 VPS，允许公网 TCP 80/443，留给 Caddy 签发和续期证书。

Extract the matching game release on a Linux VPS and open an SSH terminal at the game root. Install the tools above, point DNS at the VPS, and open TCP 80 and 443. Prepare the domain that hosts your game page too.

```bash
read -rp 'Community DNS name: ' DOMAIN
read -rp 'Game page origin (https://...): ' GAME_ORIGIN
export GAME_ORIGIN
bash deploy/self-host/init-community.sh --domain "$DOMAIN" --name "湘江邻里" --cities changsha --max-players 24 --access private
curl -fsS "https://$DOMAIN/health"
```

有同版本的已发布 city-runtime 镜像时，在初始化命令末尾追加 `--image "$IMAGE"`，将 IMAGE 设为运营方提供的完整 tag 或 digest。默认用工程自带 Dockerfile 构建。三分钟是 Docker、镜像和 DNS 已就绪时的目标，首次构建、镜像下载及证书签发用时取决于 VPS。

Pass `--image "$IMAGE"` with the release operator’s pinned image reference to skip the source build. The three-minute target assumes a prepared host and cached image. First builds, downloads and certificate issuance take extra time.

私密模式首次部署会在本机终端显示一次用户名 player 和随机口令。保存到密码管理器。玩家先在浏览器访问 `https://你的域名/city` 完成 HTTP Basic 登录，看到 HTTP 426 表示已通过反代认证，再在游戏的社区服入口填写脚本打印的 WSS 地址。浏览器必须能为 WSS 握手复用该域认证；跨站凭据隔离会影响此方式。公开服首次部署时使用 `--access public`。健康端点公开，房间创建 API 要求游戏页面与 API 同源。

For a private server save the one-time terminal password. Open the HTTPS /city URL, sign in as player, then paste the WSS address in the game. HTTP 426 after login is expected. Cross-site browser credential restrictions can prevent authenticated WSS. Use public access for password-free joining. Room management requires a same-origin game page.

当前网关的房主关房操作使用 Bearer 凭据，与私密反代登录共用 Authorization 请求头，私密部署下此操作受限。Private proxy login also occupies the Authorization header used to close a managed room.

## 运维 · Operations

```bash
bash deploy/self-host/init-community.sh --status
read -rp 'New city-runtime image (tag or digest): ' IMAGE
bash deploy/self-host/init-community.sh --upgrade "$IMAGE"
bash deploy/self-host/init-community.sh --rollback
docker stop $(docker ps -q --filter label=com.docker.compose.project=block-world-community)
bash deploy/self-host/init-community.sh
```

使用同一 Linux 用户运行命令。重复启动复用原配置，升级和回退切换城市镜像并保留命名卷。备份 `${XDG_STATE_HOME:-$HOME/.local/state}/block-world-community` 和 Compose 的 city-data、caddy-data、caddy-config 卷。升级应选用与当前客户端及街区数据兼容的镜像。服务名记录在容器标签中。

Run all commands as the same Linux user. Back up the state directory and all three named volumes. Upgrade and rollback preserve these volumes and switch the city image. Keep images compatible with the client and mounted street-life catalog.

证书超时先查 A/AAAA、防火墙和端口占用；403 查 GAME_ORIGIN 是否等于玩家页面的完整源，401 查反代登录；502 查 `--status` 及容器日志。已有 Nginx 时，使用上级目录 nginx-community.conf.example，将 city_backend 指向受信内网的 4181，仅运行网关并在 Nginx 配置证书；私密模式须同时配置 auth_basic 与密码文件。

For TLS failures check DNS, firewall and listening ports. For 401 repeat proxy login, for 403 check the page origin, and for 502 check gateway health. With an existing Nginx TLS endpoint, run the gateway separately on a trusted network and use the sibling community Nginx example, including Basic authentication for private access.
