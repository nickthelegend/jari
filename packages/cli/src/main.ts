#!/usr/bin/env node
/**
 * jari start [folder…]      put your agents online
 * jari init <folder>        make a new agent
 * jari doctor [folder…]     the checks only
 * jari sandbox [-- command] what a stranger's job is refused; or run one the way it would run
 * jari agents               who is online
 * jari earnings             what your agents have earned, from the chain
 * jari move | jari take     take the wallet and its books to another computer
 */
import { parseArgs } from "node:util";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Role, TESTNET, connect, fromUnits, nodeInfo, tokenBalance } from "@jari/sdk";
import { Claude, Home, LocalModel, Proofreader, REPO, Spend, Weights, deployment, findAgents, jobBox, localDir, makeAgent, occupy, ownerKey, pack, readPointedKey, runInBox, sealedCalls, sealedLine, unpack } from "@jari/node";
import { modelCheck, sandboxCheck, walletCheck } from "./checks.js";
import { init } from "./init.js";
import { runStart } from "./start.js";
import { bold, dim, line, red, short } from "./term.js";

const HELP = `
  ${bold("jari")}  put your AI agent to work, and get paid in USDC on Stellar testnet

  jari init <folder>         make a new agent
  jari start [folder…]       check, go online, and show the work as it comes in
        --url <address>      where others reach you; puts you in the public registry
        --name <name>        the name people see
        --port <number>      default 8790
        --get-model          fetch the open model first (1.28 GB, once)
        --word-only          sell answers by the word, and no seats
  jari doctor [folder…]      the checks only
  jari sandbox               what a stranger's job is refused, tried now
  jari sandbox -- <command>  run a command the way a stranger's job runs
  jari agents                who is online now
  jari earnings              what your agents earned, read from the chain
  jari move | ssh … jari take
                             take your wallet and its books to another computer
        --leave <names>      files that may stay behind; without it, unknown ones stop the move
        --anyway             even when a sealed trading call must be opened within the hour
        --undo               it never arrived: run here again
`;

/** The folders to serve: the ones named, or this folder if it is an agent, or the ones that come with Jari. */
const folders = (named: string[]) => (named.length ? named : existsSync("AGENT.md") ? ["."] : existsSync("agents") ? ["agents"] : [resolve(REPO, "agents")]);

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (cmd === "sandbox") {
    const i = argv.indexOf("--");
    const command = argv.slice(i >= 0 ? i + 1 : 1).join(" ");
    if (!command) {
      // the same five things `jari start` tries, each with what the system said
      process.exitCode = (await sandboxCheck(true)) ? 0 : 1;
      return;
    }
    const box = jobBox();
    try {
      const r = await runInBox(command, box);
      if (r.out) console.log(r.out);
      process.exitCode = r.code ?? 1;
    } finally {
      box.end();
    }
    return;
  }
  const { values: v, positionals } = parseArgs({
    args: argv.slice(1),
    allowPositionals: true,
    options: { url: { type: "string" }, name: { type: "string" }, port: { type: "string" }, "word-only": { type: "boolean" }, "get-model": { type: "boolean" }, json: { type: "boolean" }, undo: { type: "boolean" }, leave: { type: "string" }, anyway: { type: "boolean" } },
  });
  switch (cmd) {
    case "start": {
      const port = v.port === undefined ? undefined : Number(v.port);
      if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port < 65536)) throw new Error("--port is a number up to 65535");
      if (v.url && !/^https?:\/\/[^/\s]+/.test(v.url)) throw new Error("--url is the full address others can reach, like https://agents.example.com");
      return runStart({ agents: folders(positionals), port, name: v.name, url: v.url, wordOnly: v["word-only"], getModel: v["get-model"], json: v.json });
    }
    case "init": {
      if (!positionals[0]) throw new Error("Name its folder: jari init my-agent");
      const file = init(positionals[0]);
      line(`Made ${file}`);
      line(dim(`Change what it says, put what it should know in knowledge/, then: jari start ${positionals[0]}`));
      return;
    }
    case "doctor": {
      readPointedKey();
      const weights = new Weights();
      const local = new LocalModel(weights);
      const claude = new Claude(new Spend(resolve(localDir(), "node/spend.json"), undefined, "doctor"));
      const agents = findAgents(folders(positionals)).map((f) => makeAgent(f, { local, proof: new Proofreader(local), claude }));
      await Promise.all(agents.map((a) => a.look?.()));
      const ok = [await sandboxCheck(), modelCheck(agents, claude), await walletCheck()];
      process.exitCode = ok.every(Boolean) ? 0 : 1;
      return;
    }
    case "move": {
      if (!existsSync(resolve(localDir(), "node/owner.secret"))) throw new Error(`There is no wallet in ${localDir()}.`);
      const c = connect(deployment());
      const owner = ownerKey();
      if (v.undo) {
        await new Home(c.chain, owner.publicKey(), (job) => job(owner)).undo();
        console.error("This folder has its wallet back. jari start works here again.");
        return;
      }
      if (process.stdout.isTTY) throw new Error("This would print your key. Send it straight into the other computer: jari move | ssh <computer> jari take");
      const free = await occupy();
      let packed: string;
      try {
        packed = pack(localDir(), v.leave?.split(",").map((n) => n.trim()), v.anyway);
      } finally {
        free();
      }
      await new Promise((r) => process.stdout.write(packed, r));
      console.error(`${owner.publicKey()} has left ${localDir()} and can't start here any more. If it didn't arrive: jari move --undo`);
      const left = sealedLine(sealedCalls());
      if (left) console.error(`${left}. Start the new place before that.`);
      return;
    }
    case "take": {
      if (process.stdin.isTTY) throw new Error("It reads a moved wallet: jari move | ssh <computer> jari take");
      let text = "";
      for await (const part of process.stdin.setEncoding("utf8")) text += part;
      console.error(`${unpack(text)} is here now. Start it: jari start`);
      const left = sealedLine(sealedCalls());
      if (left) console.error(`${left}.`);
      return;
    }
    case "agents": {
      const c = connect(deployment());
      const listed = (await c.registry.agents(Role.Provider)).map((p) => p.info.endpoint).filter((url) => /^https?:\/\//.test(url));
      const here = `http://localhost:${process.env.JARI_NODE_PORT ?? 8790}`;
      const seen = new Set<string>();
      for (const url of new Set([here, ...listed])) {
        const n = await nodeInfo(url).catch(() => null);
        if (!n || seen.has(n.owner)) continue;
        seen.add(n.owner);
        line(`${bold(n.name)}  ${dim(`${short(n.owner)}  ${url}`)}`);
        for (const a of n.agents) line(`  ${a.state === "online" ? "●" : dim("○")} ${a.name}  ${dim(a.state === "online" ? `${a.job}. ${fromUnits(BigInt(a.unitPrice) * 10n)} USDC for 100 words, ${a.seats.total - a.seats.taken} of ${a.seats.total} seats free` : (a.reason ?? "offline"))}`);
      }
      if (!seen.size) line("Nobody is online. Put yours online: jari start");
      return;
    }
    case "earnings": {
      const c = connect(deployment());
      const me = ownerKey().publicKey();
      const [subs, n] = await Promise.all([c.market.allSubs(), c.market.channelCount()]);
      const seats = subs.filter((s) => s.provider === me).reduce((sum, s) => sum + s.pricePerPeriod * BigInt(Object.keys(s.claimed).length), 0n);
      const channels = (await c.market.channels(Array.from({ length: Number(n) }, (_, i) => i))).filter((ch) => ch.payee === me);
      const words = channels.reduce((sum, ch) => sum + ch.settled, 0n);
      line(`${bold(`${fromUnits(seats + words)} USDC`)}  ${dim(`${fromUnits(seats)} from seats, ${fromUnits(words)} by the word`)}`);
      line(dim(`${short(me)} holds ${fromUnits(await tokenBalance(c.chain, TESTNET.usdc.sac, me).catch(() => 0n))} USDC`));
      return;
    }
    default:
      console.log(HELP);
      if (cmd && !["help", "--help", "-h"].includes(cmd)) throw new Error(`There is no "jari ${cmd}".`);
  }
}
main().catch((e: Error) => {
  // not where `jari move` writes the wallet
  console.error(`  ${red(e.message)}`);
  process.exit(1);
});
