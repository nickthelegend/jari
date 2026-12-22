# The agents on a server

Two containers: `jari start` behind Traefik (linux/amd64, 2.5 GB of memory at most, no public web app), and the two trading agents beside it, which nobody outside can reach. It needs Docker, the network `coolify`, this checkout at `/opt/hk/jari/app`, and `/opt/hk/jari/.env` (mode 600) with one name in it: `ANTHROPIC_API_KEY`. Without that key the Page watcher and the Code reviewer are offline and say so.

```sh
docker compose -f /opt/hk/jari/app/deploy/compose.yaml up -d --build
```

It refuses to start until a wallet has been moved in (see below), so it can never open a second trading record by accident. To begin with a new owner instead, put `JARI_WALLET=new` before the command once: that makes a wallet in the volume `jari-data`.

A start puts the owner in the public registry with its plans and fetches the open model (1.28 GB) if it isn't there. `docker compose … logs -f` shows what `jari start` shows.

## The page

It is static: `pnpm --filter @jari/web build`, then serve `packages/web/dist`. Two variables are read while it builds: `VITE_JARI_NODE`, the address of
these agents, and `SITE_URL`, the page's own `https://` address. Without the second one the share card has no full address and most link previews show
no picture. Vercel gives its own address, so there it can be left out.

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
| Jobs | each runs in bubblewrap: no network, no files but its own |
| Links | public addresses only, checked again at every redirect |

Docker's own settings block bubblewrap, so `compose.yaml` replaces them with `seccomp.json`. Without that the server says so and stops. `.github/workflows/agents.yml` builds the image and checks all of this when the agents change on `main`. Run by hand, it also moves a wallet between two installs while a trading call is sealed, and waits until the second one has opened it.
