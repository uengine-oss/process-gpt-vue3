#!/usr/bin/env bash
# 비루트 USER 로 바꾼 Postgres 이미지가 실제로 뜨는지 보는 회귀 시험 (Trivy DS-0002 고친 뒤).
#
#   scripts/security/postgres-nonroot-smoke.sh <image> <cli|compose> [--from <old-image>] [extension ...]
#
#   cli      supabase CLI 가 DB 컨테이너를 띄우는 방식을 그대로 흉내 낸다 — 진입점을 `sh -c` 로 덮어
#            /etc/postgresql.schema.sql · migrate.sh · pgsodium 키 · postgresql.conf 를 쓴 뒤
#            docker-entrypoint.sh 를 부른다. 데이터는 새 이름 있는 볼륨(이미지 디렉터리 소유자를 물려받음).
#   compose  docker-compose/docker-compose.yaml 의 db · db-init 서비스 방식 — 데이터 디렉터리를 root 소유
#            빈 디렉터리(리눅스에서 처음 bind mount 할 때와 같음)로 두고, db-init(root, 소유자만 맞춤) 뒤
#            db 를 이미지 USER 로 띄운다.
#   --from   그 볼륨을 먼저 <old-image>(root 로 시작하던 옛 이미지)로 초기화해 두고 새 이미지로 다시 띄운다
#            — 이미 쓰던 볼륨이 그대로 열리는지.
#   extension  띄운 뒤 supabase_admin 으로 CREATE EXTENSION 해 볼 확장(age · ontological).
#   PGNR_SKIP_INIT=1  compose 에서 db-init 을 건너뛴다 — root 소유 디렉터리에서 비루트 db 가 실패하는 것(대조)을 본다.
#
# 확인하는 것: PID 1 이 root 가 아님 · pg_isready · 확장 생성과 간단한 질의. 실패하면 종료 코드 1 과 로그 끝.
set -euo pipefail

IMAGE="${1:?image}"; MODE="${2:?cli|compose}"; shift 2
FROM=""
if [ "${1:-}" = "--from" ]; then FROM="$2"; shift 2; fi
EXTS=("$@")

NAME="pgnr-smoke-$$"
VOL="$NAME-data"
PW=postgres
cleanup() {
    docker rm -f "$NAME" "$NAME-old" "$NAME-init" >/dev/null 2>&1 || true
    docker volume rm "$VOL" >/dev/null 2>&1 || true
}
trap cleanup EXIT

log() { printf '\033[1;36m[pg-nonroot] %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m[pg-nonroot] FAIL: %s\033[0m\n' "$*"; docker logs --tail 40 "$NAME" 2>&1 || true; exit 1; }

# supabase CLI 2.x(internal/db/start)가 DB 컨테이너에 주는 진입점과 같은 꼴 — 명령줄을 먼저 모두 잇고
# heredoc 본문을 차례로 둔다. migrate.sh 는 이미지에 든 것을 그대로 다시 쓴다(쓰기 권한만 본다).
cli_entry() { # <image>
    local migrate
    migrate="$(docker run --rm --entrypoint cat "$1" /docker-entrypoint-initdb.d/migrate.sh)"
    cat <<SH
cat <<'EOF' > /etc/postgresql.schema.sql && \\
cat <<'EOF' > /docker-entrypoint-initdb.d/migrate.sh && \\
cat <<'EOF' > /etc/postgresql-custom/pgsodium_root.key && \\
cat <<'EOF' >> /etc/postgresql/postgresql.conf && \\
docker-entrypoint.sh postgres -D /etc/postgresql
select 1;
EOF
$migrate
EOF
d4dc5b6d4a1d6a10b2c1e76112c994d65db7cec380572cc1839624d4be3fa275
EOF
# pg-nonroot smoke
EOF
SH
}

run_db() { # <image> <name> [--user root]
    local image="$1" name="$2"; shift 2
    if [ "$MODE" = cli ]; then
        docker run -d --name "$name" "$@" -v "$VOL:/var/lib/postgresql/data" \
            -e POSTGRES_PASSWORD="$PW" -e POSTGRES_HOST=/var/run/postgresql \
            -e JWT_SECRET=super-secret-jwt-token-with-at-least-32-characters-long -e JWT_EXP=3600 \
            -e 'POSTGRES_INITDB_ARGS=--lc-collate=C.UTF-8' \
            --entrypoint sh "$image" -c "$(cli_entry "$image")" >/dev/null
    else
        docker run -d --name "$name" "$@" \
            --mount "type=volume,src=$VOL,dst=/var/lib/postgresql/data,volume-nocopy=true" \
            -e POSTGRES_PASSWORD="$PW" -e POSTGRES_HOST=/var/run/postgresql -e PGPASSWORD="$PW" \
            -e JWT_SECRET=super-secret-jwt-token-with-at-least-32-characters-long -e JWT_EXP=3600 \
            "$image" postgres -c config_file=/etc/postgresql/postgresql.conf -c log_min_messages=fatal >/dev/null
    fi
}

wait_ready() { # <name>
    local name="$1" i
    for i in $(seq 1 90); do
        if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" != true ]; then
            NAME="$name" fail "컨테이너가 멈췄다"
        fi
        if docker exec "$name" pg_isready -U postgres -h 127.0.0.1 -q 2>/dev/null; then
            # 초기화 중에는 임시 서버가 잠깐 떴다 내려간다 — 두 번 연속 확인.
            sleep 2
            docker exec "$name" pg_isready -U postgres -h 127.0.0.1 -q 2>/dev/null && return 0
        fi
        sleep 2
    done
    NAME="$name" fail "3분 안에 pg_isready 가 되지 않았다"
}

docker volume create "$VOL" >/dev/null
if [ "$MODE" = compose ]; then
    # 리눅스에서 처음 bind mount 하는 데이터 디렉터리는 root 소유 빈 디렉터리다.
    docker run --rm --user root --entrypoint sh \
        --mount "type=volume,src=$VOL,dst=/d,volume-nocopy=true" "$IMAGE" -c 'chown 0:0 /d && chmod 755 /d'
fi

if [ -n "$FROM" ]; then
    log "옛 이미지($FROM, root 로 시작)로 볼륨을 먼저 초기화"
    run_db "$FROM" "$NAME-old"
    wait_ready "$NAME-old"
    docker stop -t 30 "$NAME-old" >/dev/null
    docker rm "$NAME-old" >/dev/null
fi

if [ "$MODE" = compose ] && [ "${PGNR_SKIP_INIT:-0}" != 1 ]; then
    log "db-init — root 로 데이터 디렉터리 소유자만 맞춘다 (docker-compose.yaml 의 db-init 과 같은 명령)"
    docker run --rm --name "$NAME-init" --user root --entrypoint sh \
        --mount "type=volume,src=$VOL,dst=/var/lib/postgresql/data,volume-nocopy=true" "$IMAGE" \
        -c 'chown postgres:postgres /var/lib/postgresql/data && chmod 700 /var/lib/postgresql/data && find /var/lib/postgresql/data -mindepth 1 \! -user postgres -exec chown postgres:postgres {} +'
fi

log "$IMAGE ($MODE) 를 이미지 USER($(docker image inspect -f '{{.Config.User}}' "$IMAGE")) 로 띄운다"
run_db "$IMAGE" "$NAME"
wait_ready "$NAME"

uid="$(docker exec "$NAME" sh -c "awk '/^Uid:/ {print \$2}' /proc/1/status")"
[ "$uid" != 0 ] || fail "PID 1 이 root 로 돈다"
srv_uid="$(docker exec "$NAME" sh -c 'for p in /proc/[0-9]*; do c=$(tr "\0" " " < $p/cmdline 2>/dev/null); case "$c" in postgres*) awk "/^Uid:/ {print \$2}" $p/status; break;; esac; done')"
log "PID 1 uid=$uid · postgres 서버 uid=${srv_uid:-?}"
[ "${srv_uid:-0}" != 0 ] || fail "postgres 서버가 root 로 돈다"

for ext in "${EXTS[@]}"; do
    case "$ext" in
        age) sql="CREATE EXTENSION IF NOT EXISTS age; LOAD 'age'; SET search_path = ag_catalog, \"\$user\", public;
                  SELECT count(*) FROM ag_catalog.create_graph('pgnr_smoke');
                  SELECT * FROM cypher('pgnr_smoke', \$\$ CREATE (n:Smoke {v: 1}) RETURN n.v \$\$) AS (v agtype);" ;;
        ontological) sql="CREATE EXTENSION IF NOT EXISTS ontological CASCADE;
                  SELECT extname, extversion FROM pg_extension WHERE extname = 'ontological';" ;;
        *) sql="CREATE EXTENSION IF NOT EXISTS \"$ext\";" ;;
    esac
    out="$(docker exec -e PGPASSWORD="$PW" "$NAME" psql -h 127.0.0.1 -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -tA -c "$sql" 2>&1)" \
        || fail "확장 $ext: $out"
    log "확장 $ext 확인: $(echo "$out" | tail -1)"
done

log "PASS — $IMAGE ($MODE${FROM:+, 옛 볼륨 $FROM}) 비루트로 기동"
