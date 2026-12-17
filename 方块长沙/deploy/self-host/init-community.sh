#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
die() { printf '%s\n' "$*" >&2; exit 1; }
usage() {
  echo 'init-community.sh --domain HOST [--name NAME --cities changsha --max-players N --access private|public --image TAG_OR_DIGEST]'
  echo 'init-community.sh [--status | --upgrade TAG_OR_DIGEST | --rollback]'
}
mode=start
domain= name= cities= cap= access= image=
while (($#)); do
  case $1 in
    --domain|--name|--cities|--max-players|--access|--image|--upgrade)
      [[ $# -ge 2 && -n $2 && $2 != --* ]] || die "Missing value for $1"
      case $1 in
        --domain) domain=$2 ;; --name) name=$2 ;; --cities) cities=$2 ;;
        --max-players) cap=$2 ;; --access) access=$2 ;; --image) image=$2 ;;
        --upgrade) [[ $mode == start ]] || die 'Choose one operation'; mode=upgrade; image=$2 ;;
      esac
      shift 2 ;;
    --status|--rollback)
      [[ $mode == start ]] || die 'Choose one operation'; mode=${1#--}; shift ;;
    --help|-h) usage; exit ;;
    *) die "Unknown option: $1" ;;
  esac
done
label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
valid_host() { [[ ${#1} -le 253 && $1 =~ ^($label\.)+[a-z]{2,63}$ ]]; }
[[ -z $domain ]] || valid_host "$domain" || die 'Invalid DNS name'
[[ -z $cities || $cities == changsha ]] || die 'Supported city: changsha'
[[ -z $cap || $cap =~ ^[1-9][0-9]{0,3}$ ]] || die 'Player cap must be 1..9999'
[[ -z $access || $access == private || $access == public ]] || die 'Invalid access mode'
[[ -z $name || ( ${#name} -le 48 && $name =~ ^[[:alnum:]一-龥_\ -]+$ ) ]] || die 'Invalid display name'
if [[ -n $image ]]; then
  [[ $image =~ ^[a-z0-9][a-z0-9./:_-]*(:[A-Za-z0-9_][A-Za-z0-9._-]*|@sha256:[0-9a-f]{64})$ && $image != *:latest ]] || die 'Specify an explicit image tag or digest'
fi
if [[ $mode != start && -n $domain$name$cities$cap$access ]]; then die 'Installation options require start mode'; fi
if [[ $mode == status || $mode == rollback ]]; then [[ -z $image ]] || die 'Unexpected image'; fi
docker compose version >/dev/null || die 'Docker Compose v2 required'

export COMMUNITY_STATE="${XDG_STATE_HOME:-$HOME/.local/state}/block-world-community"
mkdir -p -- "$COMMUNITY_STATE"
chmod 700 "$COMMUNITY_STATE"
exec 9>"$COMMUNITY_STATE/lock"
flock -n 9 || die 'Another deployment operation is active'
settings=$COMMUNITY_STATE/settings
versions=$COMMUNITY_STATE/images
policy=$COMMUNITY_STATE/access.caddy
if [[ -f $settings ]]; then
  mapfile -t saved < "$settings"
  [[ ${#saved[@]} == 6 && -f $policy ]] || die 'Incomplete deployment settings'
  [[ ${domain:-${saved[0]}} == "${saved[0]}" && ${name:-${saved[1]}} == "${saved[1]}" &&
     ${cities:-${saved[2]}} == "${saved[2]}" && ${cap:-${saved[3]}} == "${saved[3]}" &&
     ${access:-${saved[4]}} == "${saved[4]}" ]] || die 'Existing settings differ'
  domain=${saved[0]} name=${saved[1]} cities=${saved[2]} cap=${saved[3]} access=${saved[4]} origins=${saved[5]}
else
  [[ $mode == start && -n $domain ]] || die 'Initialize with --domain first'
  volumes=$(docker volume ls -q --filter label=com.docker.compose.project=block-world-community)
  [[ -z $volumes ]] || die 'Existing community volumes found; restore the original state directory first'
  name=${name:-Community} cities=${cities:-changsha} cap=${cap:-24} access=${access:-private}
  origins=https://$domain
  if [[ -n ${GAME_ORIGIN:-} && $GAME_ORIGIN != "$origins" ]]; then
    [[ $GAME_ORIGIN == https://* ]] && valid_host "${GAME_ORIGIN#https://}" || die 'Invalid GAME_ORIGIN'
    origins=$origins,$GAME_ORIGIN
  fi
  getent ahosts "$domain" >/dev/null || die 'Check DNS A/AAAA records'
  listeners=$(ss -H -ltn '( sport = :80 or sport = :443 )') || die 'Install iproute2 (ss)'
  [[ -z $listeners ]] || die 'TCP 80/443 already in use'
  if [[ $access == private ]]; then
    exec 3>/dev/tty || die 'Private initialization requires an interactive terminal'
    docker pull caddy:2.10.2-alpine >/dev/null
    set +a
    unset password
    password=$(openssl rand -hex 18)
    hash=$(printf '%s\n' "$password" | docker run --rm -i --log-driver none caddy:2.10.2-alpine caddy hash-password)
    [[ $hash =~ ^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$ ]] || die 'Password hashing failed'
    printf 'basic_auth {\n    player %s\n}\nrequest_header -Authorization\n' "$hash" > "$policy.tmp"
  else
    printf '# Public community\n' > "$policy.tmp"
  fi
  mv "$policy.tmp" "$policy"
  printf '%s\n' "$domain" "$name" "$cities" "$cap" "$access" "$origins" > "$settings.tmp"
  if [[ $access == private ]]; then
    printf 'Community login: player / %s\n' "$password" >&3
    unset password hash
  fi
  mv "$settings.tmp" "$settings"
fi
export PUBLIC_HOST=$domain COMMUNITY_NAME=$name ENABLED_CITIES=$cities PLAYER_CAP=$cap GAME_ORIGINS=$origins
compose() { docker compose -p block-world-community -f docker-compose.community.yml "$@"; }
current= previous=
if [[ -f $versions ]]; then
  mapfile -t history < "$versions"
  current=${history[0]} previous=${history[1]:-}
fi
export CITY_IMAGE=$current
if [[ $mode == status ]]; then
  [[ -n $current ]] || die 'Installation has not finished'
  compose ps
  curl -fsS --max-time 10 "https://$domain/health"
  exit
fi
if [[ $mode == rollback ]]; then
  [[ -n $previous ]] || die 'No previous image'
  CITY_IMAGE=$previous
elif [[ $mode == upgrade || -z $current ]]; then
  if [[ -n $image ]]; then
    docker pull "$image"
    id=$(docker image inspect --format '{{.Id}}' "$image")
  else
    tar -C ../.. -cf - deploy/Dockerfile package.json server src cities shared-assets |
      docker build --target city-runtime -f deploy/Dockerfile --iidfile "$COMMUNITY_STATE/build-id" -
    id=$(cat "$COMMUNITY_STATE/build-id")
  fi
  [[ $id =~ ^sha256:[0-9a-f]{64}$ ]] || die 'Invalid image ID'
  CITY_IMAGE=block-world-community:${id#sha256:}
  docker tag "$id" "$CITY_IMAGE"
elif [[ -n $image ]]; then
  installed_id=$(docker image inspect --format '{{.Id}}' "$image")
  [[ $current == "block-world-community:${installed_id#sha256:}" ]] || die 'Use --upgrade to change the installed image'
fi
if ! compose up -d --wait; then
  if [[ -n $current && $CITY_IMAGE != "$current" ]]; then CITY_IMAGE=$current compose up -d --wait; fi
  die 'Deployment failed; check compose status'
fi
if [[ $CITY_IMAGE != "$current" ]]; then
  printf '%s\n' "$CITY_IMAGE" "$current" > "$versions.tmp"
  mv "$versions.tmp" "$versions"
fi
curl -fsS --retry 15 --retry-all-errors --retry-delay 2 --retry-max-time 90 \
  --max-time 5 "https://$domain/health" >/dev/null || die 'Gateway started; verify public DNS, TLS and ports with --status'
printf 'HTTPS health: https://%s/health\nCommunity WSS: wss://%s/city\n' "$domain" "$domain"
