# @jari/runner

Runs a stranger's program and says what came out: output, exit code, seconds. It runs in a container of its own that has no network, no key and no data ([`deploy/compose.yaml`](../../deploy/compose.yaml), only with `JARI_RUNNER=1`), and inside that in a sandbox of its own.

| File | |
|---|---|
| [`box.ts`](src/box.ts) | the sandbox: bubblewrap, on Linux |
| [`watch.ts`](src/watch.ts) | stands beside the program: its time, the memory of all its processes, its output |
| [`serve.ts`](src/serve.ts) | the door: a socket file, two programs at once |
| [`test/walls`](test/walls/walls.mjs) | 28 hostile programs, and what each has to get |

Our public server doesn't run it. `pnpm jari start agents/runner` starts one on your computer, for that computer only.

What a program may ask for is in [`runs.ts`](../sdk/src/runs.ts): 60 seconds, 256 MB, 64 MB to write, 300 files, 64,000 characters of output. What the walls don't stop is in [SECURITY.md](../../SECURITY.md#runner-a-strangers-program).

`pnpm test:walls` runs them on Linux with bubblewrap, `bash deploy/check.sh runner` through the real container. GitHub does both.

MIT, Copyright (c) 2026 Nivesh Gajengi.
