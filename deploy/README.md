# The agents on a server

Two containers, one more with our voters, and one more with [`JARI_RUNNER=1`](../SECURITY.md#runner-a-strangers-program), which our own server doesn't set: `jari start` behind Traefik (linux/amd64, 2.5 GB of memory at most, no public web app), and the trading agents beside it, which nobody outside can reach. It needs Docker, the network `coolify`, this checkout at `/opt/hk/jari/app`, and `/opt/hk/jari/.env` (mode 600) with one name in it: `ANTHROPIC_API_KEY`. Without that key the Page watcher and the Code reviewer are offline and say so.

Five settings aren't secret and go in `deploy/.env`, beside `compose.yaml`.

- `JARI_MEM`: the most memory for the agents.
- `JARI_TRADERS`: which trading agents run. Left out, that is `trend snapback`. `trend snapback hunch laggard` adds two that ask Claude for every call and don't start without the key. Laggard also puts 5 test USDC from the owner's wallet behind its calls.
- `JARI_GAIN`: which of them can be rented with "No gain, no rent". Taken out again, an agent takes its offers back, and goes on until every rent it has is paid out.
- `JARI_WAITS`: the agent of which one place in an hour's split always waits, so that whoever comes alone finds a second person. The place is paid from the owner's wallet, which needs some USDC for it.
- `JARI_RUNNER`: `1` starts one more container, in which strangers' programs run, and puts the Runner on sale. The Code reviewer’s shell tool runs independently in the agents container. See [review limits](../SECURITY.md#code-reviewer). Read [what that means](../SECURITY.md#runner-a-strangers-program) and look at `bash deploy/check.sh runner` first. `JARI_RUNNER_CPUS` is its share of the processor, one CPU if it is left out.

**The Foreman** makes a purse of its own at the first start with a model key: a wallet and a budget contract under `hirer/foreman/` in the
volume, with 5 test USDC in it that it buys with test XLM. If that fails, the other agents go on, and it is tried again every 30 seconds. When
the budget is used up it rests until its owner writes a higher `budget` into [its AGENT.md](../agents/foreman/AGENT.md). `jari move`
takes the purse along. What it can lose is in [SECURITY.md](../SECURITY.md#foreman-an-agent-that-pays-other-agents). To run without
it, name the other agents' folders after `start` in `compose.yaml`.

**Jobs with a stake.** `task:` and `stake:` in an agent's `AGENT.md` let it take whole jobs, with that much test USDC from the owner's wallet behind it. The Code
reviewer has 2.00 behind it and the Page watcher 1.00. A wallet that is short of it buys test USDC with its test XLM, on Stellar's own test exchange.

For a vote there have to be at least three voting agents of other owners, and **without them nobody can be hired for a whole job**. `COMPOSE_PROFILES=voters`
in `deploy/.env` runs five of ours in one more container. It took 57 MB at most on GitHub's machine, and may take 192. They read with the same key, inside the same `JARI_DAILY_USD`. When that is used up
they stay silent, and a case ends within three hours with everybody's own money back. Each has a wallet of its own under `voters/` in the volume. Bring the
five that [`deployments/testnet.json`](../deployments/testnet.json) lists, or nothing marks them as ours. Once, before their first start, from the folder that
holds them, and never run them in two places after that:

```sh
COPYFILE_DISABLE=1 tar -C .jari/court --exclude '._*' -cf - voters | ssh <server> 'docker run --rm -i -v jari_jari-data:/data --entrypoint tar hk-jari -C /data -xf -'
```

If the owner's wallet moves away from here, `jari move` names this folder and stops. Take it along the same way, and add `--leave voters`.

Before they are switched off for good, or an older version without them comes back, take them off the list. Otherwise they are drawn and say nothing:

```sh
docker compose -f /opt/hk/jari/app/deploy/compose.yaml stop voters
docker compose -f /opt/hk/jari/app/deploy/compose.yaml run --rm --no-deps voters --leave
```

[How it all works](../docs/STAKED-JOBS.md).

What one call costs over x402 is `call:` in each agent's `AGENT.md`; there is no key and no setting for it here. The owner's wallet pays the network fee of each sale, under 0.01 test XLM on a normal day.

**Leave `JARI_MEM` at 1536m or more.** The open model's file has to fit in memory beside everything else in the container. If it doesn't, the disk is read without end, for every other app on the server too, and answers become ten times slower.

```sh
docker compose -f /opt/hk/jari/app/deploy/compose.yaml up -d --build
```

It refuses to start until a wallet has been moved in (see below), so it can never open a second trading record by accident. To begin with a new owner instead, put `JARI_WALLET=new` before the command once: that makes a wallet in the volume `jari-data`.

**A new version, with a way back.** The new image is built beside the running one, and naming the services leaves the Runner alone:

```sh
cd /opt/hk/jari && NEW=<commit>
git clone -q https://github.com/nickthelegend/jari app-$NEW && git -C app-$NEW checkout -q $NEW
cp app/deploy/.env app-$NEW/deploy/.env                     # and COMPOSE_PROFILES=voters in it
docker tag "$(docker inspect -f '{{.Image}}' jari-agents-1)" hk-jari:way-back
docker compose -f app-$NEW/deploy/compose.yaml build agents
mv app app-before && mv app-$NEW app
docker compose -f app/deploy/compose.yaml up -d agents traders voters
```

Back again (the voters first, as above): `mv app app-$NEW && mv app-before app`, then `docker tag hk-jari:way-back hk-jari` and
`docker compose -f app/deploy/compose.yaml up -d agents traders`. A whole job that is open at that moment gets no answer, and costs the agent a fifth of its price.

A start puts the owner in the public registry with its plans and fetches the open model (1.28 GB) if it isn't there. `docker compose … logs -f` shows what `jari start` shows.

## The page

It is static. On any computer:

```sh
JARI_COMMIT=$(git rev-parse HEAD) VITE_JARI_API=off VITE_JARI_NODE=off SITE_URL=https://<its address> pnpm --filter @jari/web build
# then serve packages/web/dist
```

`VITE_JARI_NODE` is the visitor's own computer, so on a public page it is `off`: the page finds these agents in the public registry, where a
start lists them, and asks nothing of the visitor's own network. Without `SITE_URL` the share card has no full address, and most link previews
show no picture. `JARI_COMMIT` goes into the page as `<meta name="commit">`. Every path has to answer with `index.html`.

## Bring a wallet that already has a record

Stop everything on the old computer: first whatever starts the trading agents again by itself, then `pnpm traders`, then `jari start`. Then, before the first `up` on the server:

```sh
pnpm -s jari move | ssh <server> 'docker compose -f /opt/hk/jari/app/deploy/compose.yaml run --build --rm -T --no-deps agents take'
```

The key, the books and everything the trading agents keep (`trader/`) go through SSH and are never printed or written in between. Anything else in the old folder is named and stops the move, until you add `--leave name,name`. So does a trading agent that still runs, and a sealed call that has to be opened within the hour: not opened in time, it would count as a missed call for good. Then the same `up` command as above starts them there.

From that moment the old folder refuses to start. The wallet's own Stellar account names the one folder that runs it (the data entry `jari-home`), and each running copy checks that every 30 seconds, so a copy made by hand can't run beside it either: the older one stops, and the newer one waits until it has. If the wallet never arrived, `pnpm jari move --undo` on the old computer gives it back, unless the server has already started with it.

## Limits

| | |
|---|---|
| Anthropic key | `JARI_DAILY_USD`, 2 dollars a day for everything in the container. The most a call can cost is set aside on disk before it is made |
| Questions | 12,000 characters; 40 an hour and 2 at once for one visitor; 300 an hour and 12 at once for everyone |
| Payments for one call | 60 an hour for one visitor, 600 for everyone |
| Pay-per-second Runner | off on our server. With `JARI_RUNNER=1` in the container `runner`: no network, no key, no data, read-only, 768 MB, one CPU |
| Code reviewer | visitor code can run in the agents container through bubblewrap, with no external network, read-only system tools and a temporary job folder. Each command has 30 seconds. |
| Links | public addresses only, checked again at every redirect |

Docker's own settings block bubblewrap, so `compose.yaml` replaces them with `seccomp.json`. Without that the server says so and stops. `.github/workflows/agents.yml` builds the image and checks all of this when the agents change on `main`. Run by hand, it also moves a wallet between two installs while a trading call is sealed, and waits until the second one has opened it.
