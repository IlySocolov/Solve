#!/usr/bin/env bash
set -Eeuo pipefail

root=/opt/solve
public_host=${SOLVE_PUBLIC_HOST:-solveerp.ru}
frontend="$root/frontend/current"
leader="$root/background/leader"
upstream=/etc/nginx/solve-crm-upstream.conf
retirement_timer=solve-crm-retire.timer
sites=(/etc/nginx/sites-available/solve /etc/nginx/sites-available/solve-domain)
template_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

fail() { printf '%s\n' "$*" >&2; exit 1; }
verify_release_assets() {
  /opt/solve-node/current/bin/node "$template_dir/verify-release-assets.mjs" "$1" || fail 'Release assets failed validation.'
}

case "${1:-}" in
  frontend|backend) [[ $# == 2 ]] || fail "Usage: $0 frontend|backend /opt/solve/releases/<prepared-release>" ;;
  retire-drained) [[ $# == 1 ]] || fail "Usage: $0 retire-drained" ;;
  *) fail "Usage: $0 frontend|backend /opt/solve/releases/<prepared-release> | retire-drained" ;;
esac
mode=$1
[[ $EUID == 0 ]] || fail 'Run the release script as root on the SOLVE host.'
[[ $public_host =~ ^[a-zA-Z0-9.-]+$ ]] || fail 'Invalid public host.'

exec 9>"$root/.release.lock"
flock -x 9

if [[ -n ${SOLVE_EXPECT_BACKEND:-} && $(readlink -e "$root/current") != "$SOLVE_EXPECT_BACKEND" ]]; then
  fail 'The active backend changed while preparing this release.'
fi
if [[ -n ${SOLVE_EXPECT_FRONTEND:-} && $(readlink -e "$frontend") != "$SOLVE_EXPECT_FRONTEND" ]]; then
  fail 'The active frontend changed while preparing this release.'
fi

atomic_link() {
  local target=$1 path=$2 scratch
  scratch=$(mktemp -d "${path%/*}/.link.XXXXXX")
  ln -s -- "$target" "$scratch/link"
  mv -Tf -- "$scratch/link" "$path"
  rmdir -- "$scratch"
}

atomic_text() {
  local path=$1 value=$2 scratch
  scratch=$(mktemp "${path}.XXXXXX")
  printf '%s\n' "$value" >"$scratch"
  chmod 644 "$scratch"
  mv -Tf -- "$scratch" "$path"
}

write_upstream() { atomic_text "$upstream" "proxy_pass http://127.0.0.1:$1;"; }

active_port() {
  if [[ ! -f $upstream ]]; then printf '3185\n'; return; fi
  sed -nE 's|^proxy_pass http://127\.0\.0\.1:(318[567]);$|\1|p' "$upstream"
}

public_get() {
  curl --resolve "$public_host:443:127.0.0.1" --connect-timeout 2 --max-time 5 -fsS "https://$public_host$1"
}

direct_get() {
  curl --connect-timeout 2 --max-time 5 -fsS -H "Host: $public_host" "http://127.0.0.1:$1$2"
}

is_healthy() { direct_get "$1" /api/health | grep -Fxq '{"ok":true}'; }
public_health() { public_get /api/health | grep -Fxq '{"ok":true}'; }
public_index() { public_get /login | grep -Fq "$1"; }
direct_index() { direct_get "$1" /login | grep -Fq "$2"; }
public_landing() { [[ ! -f $1 ]] || public_get / | cmp -s -- "$1" -; }

public_slot() {
  local headers
  headers=$(curl --resolve "$public_host:443:127.0.0.1" --connect-timeout 2 --max-time 5 -fsS -D - -o /dev/null "https://$public_host/api/health") || return
  if [[ $1 == 3185 ]]; then
    ! grep -qi '^X-Solve-Deploy-Slot:' <<<"$headers"
  else
    tr -d '\r' <<<"$headers" | grep -Fixq "X-Solve-Deploy-Slot: $1"
  fi
}

direct_slot() {
  curl --connect-timeout 2 --max-time 5 -fsS -D - -o /dev/null -H "Host: $public_host" "http://127.0.0.1:$1/api/health" |
    tr -d '\r' | grep -Fixq "X-Solve-Deploy-Slot: $1"
}

wait_for() {
  local attempt
  for attempt in {1..25}; do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 0.4
  done
  return 1
}

old_port=$(active_port)
[[ $old_port =~ ^318[567]$ ]] || fail 'The managed upstream include is invalid.'
old_backend=$(readlink -f "$root/current")
[[ $old_backend == "$root"/releases/* ]] || fail 'The active backend is not a prepared release.'
public_health || fail 'The active public CRM is unavailable.'

remember_proxy_workers() {
  local file="$root/slots/$1.draining-workers" parent workers previous
  parent=$(cat /run/nginx.pid)
  workers=$(ps -o pid=,args= --ppid "$parent" |
    awk '$2 == "nginx:" && $3 == "worker" && $4 == "process" && $5 != "is" { print $1 }')
  previous=$(cat "$file" 2>/dev/null || true)
  atomic_text "$file" "$previous"$'\n'"$workers"
}

is_drained() {
  local file="$root/slots/$1.draining-workers" worker workers connections
  [[ -f $file ]] || return 1
  workers=$(ps -eo pid=,args= | awk '$2 == "nginx:" && $3 == "worker" && $4 == "process" { print $1 }')
  while IFS= read -r worker; do
    if [[ -n $worker ]] && grep -Fxq "$worker" <<<"$workers"; then return 1; fi
  done <"$file"
  connections=$(ss -Htan state established "( sport = :$1 )") || return 1
  [[ -z $connections ]]
}

retire() {
  local port=$1 service=$2
  if ! systemctl is-active --quiet "$service"; then return; fi
  [[ -f $root/slots/$port.draining-workers ]] || return 1
  if [[ $port != 3185 ]]; then
    direct_slot "$port" || return 1
    systemctl kill --kill-whom=main --signal=SIGUSR2 "$service" || return 1
  fi
  wait_for is_drained "$port" || return 1
  systemctl disable --now "$service" || return 1
  rm -- "$root/slots/$port.draining-workers"
}

retire_previous() {
  local current=$1 port service pending=false
  for port in 3185 3186 3187; do
    if [[ $port == "$current" ]]; then continue; fi
    service="solve-crm@$port.service"
    if [[ $port == 3185 ]]; then service=solve-crm.service; fi
    if ! retire "$port" "$service"; then
      printf 'Port %s still has work in progress. Its process remains available until the requests finish.\n' "$port" >&2
      pending=true
    fi
  done
  [[ $pending == false ]] || return 1
  atomic_text "$leader" "$current"
}

record_published_release() {
  local retention="$root/retention/retain-solve-releases.py"
  [[ -f $retention ]] || return 0
  if ! /usr/bin/python3 "$retention" published "$old_backend" "$old_frontend"; then
    printf '%s\n' 'Release was published. Retention will retry automatically.' >&2
  fi
}

if [[ $mode == retire-drained ]]; then
  [[ $old_port != 3185 ]] || fail 'The legacy service is still serving the live proxy.'
  public_slot "$old_port" >/dev/null || fail 'The active slot is unavailable.'
  retire_previous "$old_port" || exit 75
  if systemctl is-enabled --quiet "$retirement_timer"; then systemctl disable --now "$retirement_timer"; fi
  printf 'The active slot %s now owns the background jobs.\n' "$old_port"
  exit 0
fi

release=$(realpath -e -- "$2")
[[ $release == "$root"/releases/* && -f $release/dist/index.html ]] || fail 'Prepare a release inside /opt/solve/releases first.'
relative=${release#"$root/releases/"}
[[ -n $relative && $relative != */* ]] || fail 'Use a direct child of /opt/solve/releases.'
verify_release_assets "$release/dist"
entry=$(sed -nE 's|.*src="(/assets/index-[a-zA-Z0-9_-]+\.js)".*|\1|p' "$release/dist/index.html")
[[ -n $entry && -f $release/dist$entry ]] || fail 'The release is missing its versioned entry asset.'
old_frontend=$(readlink -e "$frontend" 2>/dev/null || true)
if [[ $mode == frontend && ( $old_port == 3185 || -z $old_frontend ) ]]; then
  fail 'Initialize the managed backend with a backend release first.'
fi
old_frontend=${old_frontend:-$old_backend/dist}
[[ $old_frontend == "$root"/releases/*/dist && -d $old_frontend/assets ]] || fail 'Invalid active frontend directory.'

# Clients with an earlier page may still need its lazy-loaded modules.
if [[ $old_frontend != "$release/dist" ]]; then
  verify_release_assets "$old_frontend/assets"
  cp -an -- "$old_frontend/assets/." "$release/dist/assets/"
  verify_release_assets "$release/dist"
fi

if [[ $mode == frontend ]]; then
  public_slot "$old_port" || fail 'The active proxy is not serving the configured backend.'
  frontend_published=false
  restore_frontend() {
    local status=$?
    trap - EXIT
    if [[ $frontend_published == false ]]; then atomic_link "$old_frontend" "$frontend"; fi
    exit "$status"
  }
  trap restore_frontend EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  atomic_link "$release/dist" "$frontend"
  wait_for public_index "$entry" || fail 'The new frontend was not served. Restoring the previous frontend.'
  wait_for public_landing "$release/dist/solve-site/index.html" || fail 'The new landing page was not served. Restoring the previous frontend.'
  frontend_published=true
  record_published_release
  printf 'Frontend published without restarting the backend: %s\n' "$release"
  exit 0
fi

[[ -f $release/server/index.mjs && -d $release/node_modules ]] || fail 'The backend candidate is incomplete.'
[[ $release != "$old_backend" ]] || fail 'Prepare a new backend release directory before switching.'
install -d -m 755 "$root/frontend" "$root/background" "$root/slots" /etc/solve
if [[ ! -L $frontend ]]; then atomic_link "$old_frontend" "$frontend"; fi

bootstrap_upstream() {
  local site saved
  if [[ -f $upstream ]]; then
    for site in "${sites[@]}"; do grep -Fq "include $upstream;" "$site" || fail "Missing managed upstream in $site."; done
    return
  fi
  local literal='^[[:space:]]*proxy_pass http://127\.0\.0\.1:3185;[[:space:]]*$'
  for site in "${sites[@]}"; do
    [[ $(grep -Ec "$literal" "$site") == 1 ]] || fail "Unexpected proxy directive in $site. Original configuration left active."
  done
  saved=$(mktemp -d /etc/nginx/.solve-upstream.XXXXXX)
  write_upstream 3185
  for site in "${sites[@]}"; do
    cp -a -- "$site" "$saved/${site##*/}.original"
    sed -E "s|^([[:space:]]*)proxy_pass http://127\.0\.0\.1:3185;[[:space:]]*$|\1include $upstream;|" "$site" >"$saved/${site##*/}.new"
    chmod --reference="$site" "$saved/${site##*/}.new"
    mv -Tf -- "$saved/${site##*/}.new" "$site"
  done
  remember_proxy_workers 3185
  if ! nginx -t -q || ! systemctl reload nginx; then
    for site in "${sites[@]}"; do mv -Tf -- "$saved/${site##*/}.original" "$site"; done
    rm -- "$upstream"
    rmdir -- "$saved"
    nginx -t -q && systemctl reload nginx
    fail 'Could not install the managed upstream. Restored both proxy configurations.'
  fi
  for site in "${sites[@]}"; do rm -- "$saved/${site##*/}.original"; done
  rmdir -- "$saved"
}

bootstrap_upstream
new_port=3186
if [[ $old_port == 3186 ]]; then new_port=3187; fi
unit="solve-crm@$new_port.service"
[[ $(cat "$leader" 2>/dev/null || true) != "$new_port" ]] || fail 'The standby slot currently owns background jobs.'
retire "$new_port" "$unit" || fail "Standby $unit is still draining previous requests."
listeners=$(ss -Hltn "( sport = :$new_port )")
[[ -z $listeners ]] || fail "Standby port $new_port is occupied."

install -m 644 "$template_dir/solve-crm@.service" /etc/systemd/system/solve-crm@.service
install -m 644 "$template_dir/solve-crm-retire.service" "$template_dir/$retirement_timer" /etc/systemd/system/
atomic_text "/etc/solve/slot-$new_port.env" "PORT=$new_port
CRM_FRONTEND_DIR=$frontend
CRM_DEPLOY_SLOT=$new_port
CRM_BACKGROUND_LEADER_FILE=$leader"
atomic_link "$release" "$root/slots/$new_port"
systemctl daemon-reload

started=false
switched=false
published=false
rollback() {
  local status=$?
  trap - EXIT
  if [[ $published == false ]]; then
    if [[ $switched == true ]]; then
      atomic_link "$old_backend" "$root/current"
      atomic_link "$old_frontend" "$frontend"
      remember_proxy_workers "$new_port"
      write_upstream "$old_port"
      if ! nginx -t -q || ! systemctl reload nginx || ! wait_for public_slot "$old_port"; then
        printf '%s\n' 'Rollback proxy verification failed. The standby was left running.' >&2
        exit 1
      fi
    fi
    if [[ $started == true ]]; then
      if [[ $switched == true ]]; then
        retire "$new_port" "$unit" || true
      else
        systemctl disable --now "$unit" || true
      fi
    fi
    printf '%s\n' 'Release cancelled. The previous backend remains available.' >&2
  fi
  exit "$status"
}
trap rollback EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

started=true
systemctl start "$unit"
wait_for is_healthy "$new_port" || fail 'The standby backend did not become healthy.'
direct_slot "$new_port" || fail 'The standby does not identify the configured backend slot.'
old_entry=$(sed -nE 's|.*src="(/assets/index-[a-zA-Z0-9_-]+\.js)".*|\1|p' "$old_frontend/index.html")
[[ -n $old_entry ]] && direct_index "$new_port" "$old_entry" || fail 'The standby cannot serve the active frontend.'
systemctl enable "$unit"
remember_proxy_workers "$old_port"
switched=true
write_upstream "$new_port"
nginx -t -q
systemctl reload nginx
wait_for public_slot "$new_port" || fail 'The public proxy did not reach the new backend.'
atomic_link "$release" "$root/current"
atomic_link "$release/dist" "$frontend"
wait_for public_index "$entry" || fail 'The public proxy did not serve the new frontend.'
wait_for public_landing "$release/dist/solve-site/index.html" || fail 'The public proxy did not serve the new landing page.'
published=true

if ! retire_previous "$new_port"; then
  systemctl enable --now "$retirement_timer"
fi
record_published_release
printf 'Backend slot %s now serves %s\n' "$new_port" "$release"
