#!/usr/bin/env bash
# What CI checks about the container (.github/workflows/agents.yml). Needs Docker, and the network "coolify".
#   deploy/check.sh refuses|serves|voters|runner|moves|sealed|speed
set -euo pipefail
cd "$(dirname "$0")/.."
# a server in CI has its own wallet, and is never put in the public registry or on sale
export JARI_LISTED=off JARI_PLANS=off JARI_ENV_FILE=/dev/null JARI_WALLET=new
C="docker compose -f deploy/compose.yaml"
HOST=jari-api.201-18-198-162.sslip.io
fail() { echo "FAIL: $*"; exit 1; }

case "${1:-}" in
refuses)
  # Docker's defaults block the sandbox. A public agent must then say so and stop, not go on without one.
  out=$(docker run --rm -e JARI_LISTED=off -e JARI_PLANS=off hk-jari start --url https://example.com 2>&1) && fail "it started without a sandbox: $out"
  echo "$out"
  grep -q "Not going online: a public agent needs a sandbox" <<<"$out" || fail "it stopped for another reason"
  # As compose.yaml has it, and nothing was moved in: it must not make a second owner by accident.
  for command in start doctor; do
    out=$(env -u JARI_WALLET $C run --rm -T --no-deps agents "$command" 2>&1) && fail "it went on without a wallet: $out"
    grep "No wallet has been moved into /data yet" <<<"$out" || fail "it stopped for another reason: $out"
  done
  [ -z "$($C run --rm -T --no-deps --entrypoint find agents /data -name owner.secret)" ] || fail "it made a wallet"
  ;;
serves)
  $C up -d agents
  # Traefik as Coolify runs it, with its own certificate because this isn't the real address
  docker run -d --name proxy --network coolify -p 8443:443 -v /var/run/docker.sock:/var/run/docker.sock:ro traefik:v3.6 \
    --providers.docker=true --providers.docker.exposedbydefault=false --entrypoints.https.address=:443 >/dev/null
  ask() { curl -sk --max-time 20 --resolve "$HOST:8443:127.0.0.1" "https://$HOST:8443$1" "${@:2}"; }
  for _ in $(seq 60); do [ "$(docker inspect -f '{{.State.Health.Status}}' jari-agents-1)" = healthy ] && ask /health | grep -q '"ok":true' && break; sleep 2; done
  ask /health; echo
  $C logs --no-color | grep -q "Online at https://$HOST" || fail "it isn't online"
  owner=$(ask /agents | python3 -c 'import json, sys
d = json.load(sys.stdin)
print(d["owner"])
for a in d["agents"]: print("  ", a["name"], a["state"], a.get("reason", ""), file=sys.stderr)')
  echo "owner $owner"
  echo "--- the sandbox, in the running container"
  $C exec -T agents node packages/cli/dist/main.js sandbox
  [ "$($C exec -T agents node packages/cli/dist/main.js sandbox | grep -c refused)" = 5 ] || fail "a job isn't refused everything"
  echo "--- strangers can't see or touch the owner's side"
  for r in "GET /desk" "POST /desk/switch" "POST /desk/claim" "POST /model"; do
    code=$(ask "${r#* }" -X "${r% *}" -d '{}' -o /dev/null -w '%{http_code}'); echo "$r $code"; [ "$code" = 403 ] || fail "$r answered $code"
  done
  echo "--- a question that is too long, and too many of them"
  python3 -c 'import json; print(json.dumps({"agent":"proofreader","text":"a"*130000,"pay":{"sub":"1"},"nonce":1,"sig":""}))' >/tmp/long.json
  code=$(ask /ask -X POST --data-binary @/tmp/long.json -o /tmp/long.out -w '%{http_code}'); echo "$code $(cat /tmp/long.out)"; [ "$code" = 413 ] || fail "a long question got $code"
  for i in $(seq 41); do ask /ask -X POST -H "x-forwarded-for: 9.9.9.$i" -d '{"agent":"nobody","text":"hi","pay":{"sub":"1"},"nonce":1,"sig":""}' -o /tmp/ask.out -w '%{http_code}\n'; done | sort | uniq -c | tee /tmp/codes
  cat /tmp/ask.out; echo
  grep -q " 1 429" /tmp/codes || fail "the 41st question in an hour wasn't stopped"
  echo "--- the same wallet after a restart"
  $C restart -t 60 >/dev/null 2>&1
  for _ in $(seq 40); do ask /health | grep -q '"ok":true' && break; sleep 2; done
  again=$(ask /agents | python3 -c 'import json,sys; print(json.load(sys.stdin)["owner"])')
  [ "$owner" = "$again" ] || fail "the wallet changed from $owner to $again"
  echo "$again"
  docker rm -f proxy >/dev/null
  echo "--- the trading agents beside it, and again after the server was started anew without them"
  $C up -d traders
  works() { [ "$(docker logs jari-traders-1 2>&1 | grep -c "trend and snapback at work for $owner")" -ge "$1" ]; }
  for _ in $(seq 30); do works 1 && break; sleep 2; done
  works 1 || fail "the trading agents don't run: $(docker logs jari-traders-1 2>&1 | tail -5)"
  docker restart -t 60 jari-agents-1 >/dev/null
  for _ in $(seq 60); do works 2 && break; sleep 5; done
  works 2 || fail "they didn't come back: $(docker logs jari-traders-1 2>&1 | tail -5)"
  docker exec jari-traders-1 node -e "fetch('http://127.0.0.1:8790/health').then((r) => r.json()).then((h) => { if (h.owner !== '$owner') process.exit(1); console.log('they reach the server of', h.owner); }, () => process.exit(1))" || fail "they can't reach the server"
  $C stop traders >/dev/null 2>&1
  ;;
voters)
  if $C config --services | grep -qx voters; then fail "the voters are on without COMPOSE_PROFILES=voters"; fi
  export COMPOSE_PROFILES=voters
  out=$($C run --rm -T --no-deps voters 2>&1) && fail "they went on without a key: $out"
  grep "Setup required: the voters read with Claude" <<<"$out" || fail "they stopped for another reason: $out"
  echo "--- their wallets come in from another computer, as deploy/README.md says"
  D=$(mktemp -d); mkdir "$D/voters"; (umask 077; echo "not a key" >"$D/voters/check.secret")
  tar -C "$D" --exclude '._*' -cf - voters | docker run --rm -i -v jari_jari-data:/data --entrypoint tar hk-jari -C /data -xf -
  [ "$($C run --rm -T --no-deps --entrypoint stat voters -c '%U %a' /data/voters/check.secret)" = "node 600" ] || fail "they can't be read there"
  echo "--- five of them look at the real contract for two minutes"
  for m in ${VOTERS_TRY:-192m}; do
    JARI_VOTERS_MEM=$m $C run -d --no-deps --name "look-$m" -v "$PWD/deploy/voters-memory.mjs:/look.mjs:ro" --entrypoint node voters --max-old-space-size=96 --max-semi-space-size=2 /look.mjs >/dev/null
    code=$(docker wait "look-$m")
    docker logs "look-$m" 2>&1 | tail -20
    echo "with $m: exit $code, killed for memory: $(docker inspect -f '{{.State.OOMKilled}}' "look-$m")"
  done
  [ "$code" = 0 ] || fail "they don't work in $m"
  echo "--- one that hasn't looked for five minutes is started again, one that only just starts isn't"
  $C run -d --no-deps --name hung --entrypoint sh voters -c 'sleep 25; touch -d "10 minutes ago" /tmp/jari-voters-alive; sleep 200' >/dev/null
  sleep 20; [ "$(docker inspect -f '{{.State.Running}}' hung)" = true ] || fail "it was stopped while it started"
  code=$(timeout 150 docker wait hung) || fail "nobody stopped the one that hangs"
  echo "stopped with exit $code"; [ "$code" = 143 ] || fail "it ended in another way"
  ;;
runner)
  # the container for strangers' programs: first that it isn't there unless it is asked for, then every wall
  $C up -d runner
  [ -z "$($C ps -aq runner)" ] || fail "the Runner is on without JARI_RUNNER=1"
  export JARI_RUNNER=1
  $C up -d agents runner
  R=jari-runner-1
  for _ in $(seq 60); do [ "$(docker inspect -f '{{.State.Health.Status}}' $R)" = healthy ] && break; sleep 2; done
  docker logs $R
  echo "--- the outer wall: what the container itself has"
  is() { local got; got=$(docker inspect -f "$2" $R); echo "$1: $got"; [ "$got" = "$3" ] || fail "$1 is $got, not $3"; }
  is "network" '{{.HostConfig.NetworkMode}}' none
  is "memory" '{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}}' "805306368 805306368"
  is "processes" '{{.HostConfig.PidsLimit}}' 320
  is "read-only" '{{.HostConfig.ReadonlyRootfs}}' true
  is "rights" '{{.HostConfig.CapDrop}} {{len .HostConfig.CapAdd}} {{.HostConfig.Privileged}}' "[ALL] 0 false"
  is "what it can reach on the server" '{{range .Mounts}}{{.Destination}} {{end}}' "/run/jari "
  is "its settings" '{{range .Config.Env}}{{println .}}{{end}}' "$(docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' hk-jari-runner)"
  docker exec -i $R sh -s <<'IN' || fail "the container has more than it should"
    set -e
    [ "$(id -u)" = 1000 ] && [ "$(ls /sys/class/net)" = lo ]
    grep -q '^CapEff:.0000000000000000$' /proc/self/status && grep -q '^NoNewPrivs:.1$' /proc/self/status
    for f in /x /etc/x /usr/x /home/node/x; do ! touch $f 2>/dev/null; done
    [ ! -e /data ] && [ ! -e /app ] && [ ! -e /var/run/docker.sock ]
    ! node -e 'require("net").connect(80, "169.254.169.254").on("connect", () => process.exit(0)).on("error", () => process.exit(1))'
    ! node -e 'require("net").connect(8790, "agents").on("connect", () => process.exit(0)).on("error", () => process.exit(1))'
    echo "no right, no network, nothing to write to, nothing of the owner's"
IN
  echo "--- the inner wall: hostile programs, sent from the agents' container"
  $C exec -T agents node --input-type=module - /run/jari/runner.sock < packages/runner/test/walls/walls.mjs
  is "times it had to start again" '{{.RestartCount}}' 0
  [ -z "$(docker exec $R ls /tmp)" ] || fail "programs left files behind"
  # Docker names a memory kill after the container, also when it was only a program inside
  docker exec $R sh -c 'grep oom_kill /sys/fs/cgroup/memory.events; ps 2>/dev/null; true'
  [ "$(docker inspect -f '{{.State.Health.Status}}' jari-agents-1)" = healthy ] || fail "the agents beside it aren't well"
  echo "--- and off again"
  export JARI_RUNNER=0
  $C up -d agents runner
  [ -z "$($C ps -q runner)" ] || fail "it can't be switched off"
  ;;
moves)
  # the wallet goes from one data volume to another, as it does from a laptop to the server through SSH
  $C stop agents >/dev/null 2>&1
  $C run --rm -T --no-deps agents move | docker run --rm -i -v moved:/data hk-jari take
  out=$($C run --rm -T --no-deps agents start --port 0 2>&1) && fail "the old copy started again: $out"
  echo "$out"
  grep -q "was moved to another computer" <<<"$out" || fail "it stopped for another reason"
  docker run --rm -v moved:/data --entrypoint ls hk-jari -l /data/node
  $C run --rm -T --no-deps agents move --undo
  docker volume rm moved >/dev/null
  ;;
sealed)
  # The same move while a trading call is sealed, with two installs of compose.yaml in place of the two computers. The
  # second has to open the call in time, the first may seal no other. About 50 minutes: a call lasts at least 30.
  here="docker compose -p here -f deploy/compose.yaml"; there="env JARI_WALLET=moved docker compose -p there -f deploy/compose.yaml"
  quick() { # volume, what: a trading agent under the limits of the traders in compose.yaml
    docker run --rm --init --read-only --cap-drop ALL --security-opt no-new-privileges:true --memory 512m --cpus 0.5 --pids-limit 64 \
      --tmpfs /tmp:mode=1777 -v "$1":/data -v "$PWD/deploy/quick.mjs:/app/packages/trader/quick.mjs:ro" --entrypoint node hk-jari packages/trader/quick.mjs "$2"
  }
  online() { for _ in $(seq 90); do docker logs "$1" 2>&1 | grep -q "Online at https://$HOST" && return; sleep 2; done; docker logs "$1" 2>&1 | tail -20; fail "$1 isn't online"; }
  $here run -d --no-deps --name first agents start --url "https://$HOST" >/dev/null
  online first
  docker stop -t 90 first >/dev/null
  echo "--- a call is sealed at the first place"
  quick here_jari-data seal
  echo "--- the wallet moves"
  $here run --rm -T --no-deps agents move 2>/tmp/move.txt | $there run --rm -T --no-deps agents take || fail "the move: $(cat /tmp/move.txt)"
  cat /tmp/move.txt
  grep -q "1 trading call is sealed. The first, quick 0, has to be opened by" /tmp/move.txt || fail "it didn't say that a call is sealed"
  $there up -d agents traders
  online there-agents-1
  echo "--- the first place seals nothing more"
  code=0; quick here_jari-data seal || code=$?
  [ "$code" = 3 ] || fail "the first place went on: $code"
  echo "--- the second opens it"
  quick there_jari-data open
  $there down -v >/dev/null 2>&1; docker rm -f first >/dev/null; $here down -v >/dev/null 2>&1
  ;;
speed)
  # the model is in the volume: `jari start --get-model` fetched it
  $C up -d agents
  began=$(date +%s)
  until $C exec -T agents sh -c 'ls /data/models/*.gguf.sha256' >/dev/null 2>&1; do
    sleep 10
    $C exec -T agents sh -c 'du -m /data/models/* 2>/dev/null' || true
    if [ $(($(date +%s) - began)) -gt 600 ]; then echo "the model didn't arrive in ten minutes"; $C logs --tail 20; exit 1; fi
  done
  echo "the model arrived in $(($(date +%s) - began)) seconds"
  $C stop agents >/dev/null 2>&1
  for cpus in 2 1.5; do
    echo "--- $cpus CPUs"
    JARI_CPUS=$cpus $C run --rm --no-deps -T --entrypoint node agents packages/node/dist/speed.js
  done
  echo "--- how good it is there"
  $C run --rm --no-deps -T --entrypoint node agents packages/node/dist/proof.js
  ;;
*) echo "deploy/check.sh refuses|serves|runner|moves|sealed|speed"; exit 2 ;;
esac
