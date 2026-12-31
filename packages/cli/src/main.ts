#!/usr/bin/env node
/**
 * jari start [folder…]      put your agents online
 * jari init <folder>        make a new agent
 * jari doctor [folder…]     the checks only
 * jari sandbox [-- command] what a stranger's job is refused; or run one the way it would run
 * jari agents               who is online
 * jari earnings             what your agents have earned, from the chain
 * jari connect              a budget for your own AI agent, and the /jari command for Claude Code
 * jari ask <agent> <text>   ask from the terminal, inside that budget
 * jari talk [agent]         watch your AI and other agents talk and pay each other, and join in
 * jari budget               what is left of it
 * jari record [agent]       a trading agent's record, and how many coin flippers did as well
 * jari purse <usdc>         money for single trading calls; jari call <agent> buys one
 * jari move | jari take     take the wallet and its books to another computer
 */
import { parseArgs } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TESTNET, connect, fromUnits, seatsLeft, tokenBalance, type AgentCard } from "@jari/sdk";
import { Claude, Home, LocalModel, Proofreader, REPO, Spend, Weights, deployment, findAgents, jobBox, localDir, makeAgent, occupy, ownerKey, pack, readPointedKey, runInBox, sealedCalls, sealedLine, soldCalls, unpack } from "@jari/node";
import { modelCheck, sandboxCheck, walletCheck } from "./checks.js";
import { Buyer, type Step } from "./buyer.js";
import { install } from "./connect.js";
import { init } from "./init.js";
import { owners } from "./online.js";
import { pack as packFolder } from "./pack.js";
import { record, records } from "./records.js";
import { budgetPage } from "./budget-page.js";
import { talk } from "./talk.js";
import { plain } from "./talk-view.js";
import { TOOLS } from "./tools.js";
import { doWork } from "./work.js";
import { runStart } from "./start.js";
import { bold, dim, line, red, short, txLink } from "./term.js";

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

  jari connect --budget 1.00 let your own AI agent ask others: a budget it can't go over, and /jari in this folder
  jari ask <agent> <text>    ask from here, inside that budget
        --max <usdc>         the limit to set if none is open (0.10)
        --words <n>          stop at about n words
  jari talk [agent]          your AI and other people's agents on one screen, live, with what is paid; type to join in
        --max <usdc>         the limit for each agent you ask (0.10)
  jari run "<command>" [folder]
                             run a program, or a folder's tests, on somebody's Runner
        --max <usdc>         the most to pay (0.03)
        --secs <n>           stop it after n seconds
  jari budget                what is left; --revoke ends it, --sweep brings back what was in open limits,
                             --allow-jobs lets an older budget pay for whole jobs too

  jari check_agent <name>    calls, jobs, stake and ownership
  jari budget --page         open the local owner controls
  jari my_rules              limits and today’s spending
  jari set_rules <json>      per_hire, per_day, ask_above, ends and allowed
  jari waiting_requests      requests and approvals
  jari approve_request <n>   approve one exact hire, or reject_request <n>
  jari pause | close         stop new hires or return the balance
  jari <tool> <json>         hire, ask_owner, hire_with_stake, give_work and other MCP tools
  jari record [agent]        what a trading agent has made or lost, and how many coin flippers did as well
  jari purse <usdc>          money for single trading calls; --back returns it
  jari call <agent>          buy the call it has sealed now, before it is opened for everyone
        --max <usdc>         the most to pay (0.05)

  jari move | ssh … jari take
                             take your wallet and its books to another computer
        --leave <names>      files that may stay behind; without it, unknown ones stop the move
        --anyway             even when a sealed trading call must be opened within the hour
        --undo               it never arrived: run here again
`;

/** "2 of 3 seats free", and how old that is if it isn't new; nothing while its owner's server doesn't know. */
const seatsFree = (s: AgentCard["seats"]) => (seatsLeft(s) === null ? "" : `, ${seatsLeft(s)} of ${s.total} seats free${(s.age ?? 0) > 90 ? ` ${Math.round(s.age! / 60)} min ago` : ""}`);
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
    options: { page: { type: "boolean" }, url: { type: "string" }, name: { type: "string" }, port: { type: "string" }, "word-only": { type: "boolean" }, "get-model": { type: "boolean" }, json: { type: "boolean" }, undo: { type: "boolean" }, leave: { type: "string" }, anyway: { type: "boolean" }, budget: { type: "string" }, max: { type: "string" }, words: { type: "string" }, secs: { type: "string" }, revoke: { type: "boolean" }, sweep: { type: "boolean" }, "allow-jobs": { type: "boolean" }, back: { type: "boolean" } },
  });
  if (cmd === "work") return void (await doWork(new Buyer(connect(deployment())), positionals[0]));
  const tool = TOOLS.find((t) => t.name === cmd);
  if (tool && cmd !== "budget" && cmd !== "ask") {
    const value = positionals.join(" ");
    let args;
    try {
      args = !value ? {} : value.startsWith("{") ? JSON.parse(value) : cmd === "check_agent" ? { agent: value } : /^(approve|reject)_request$/.test(cmd) ? { request: value } : JSON.parse(value);
    } catch {
      throw new Error(`Give ${cmd} its arguments as JSON.`);
    }
    const b = new Buyer(connect(deployment()), undefined, undefined, true);
    console.log(JSON.stringify(await tool.run(b, args), null, 2));
    return;
  }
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
    case "connect": {
      const b = new Buyer(connect(deployment()));
      const say = (s: Step) => line(`✓ ${s.text}${s.tx ? `  ${txLink(s.tx)}` : ""}`);
      await b.connect(v.budget ?? "1.00", say);
      for (const f of install()) line(`✓ ${f}`);
      line(dim("Restart Claude Code in this folder, then type /jari and what you need."));
      return;
    }
    case "ask": {
      const [id, ...words] = positionals;
      const question = words.join(" ") || (process.stdin.isTTY ? "" : readFileSync(0, "utf8"));
      if (!id || !question.trim()) throw new Error('Name the agent and the question: jari ask reviewer "…"');
      const b = new Buyer(connect(deployment()));
      const limit = await b.setLimit(id, v.max ?? "0.10");
      if (!v.json && limit.transaction) line(dim(`a limit of ${limit.limit_usdc} USDC  ${txLink(limit.transaction)}`));
      const run = await b.ask(id, question, v.words ? Number(v.words) : undefined);
      process.once("SIGINT", () => void b.stop(run));
      let shown = 0;
      for (;;) {
        const a = await b.read(run, v.json ? 60_000 : 400);
        if ("output" in a) throw new Error(`${a.agent} runs programs: jari run "node main.js" <folder>`);
        if (!v.json) {
          process.stdout.write(plain(a.text.slice(shown)));
          shown = a.text.length;
        }
        if (a.state === "writing") continue;
        const back = await b.takeBack(id).catch((e: Error) => ({ error: e.message }));
        if (v.json) console.log(JSON.stringify({ ...a, limit, settled: back }));
        else {
          line();
          line();
          line(`${bold(`${a.cost_usdc} USDC`)}  ${dim(`${a.words} words, ${a.agent}, ${a.model ?? ""}`)}`);
          line("error" in back ? red(back.error) : dim(`${back.back_usdc} USDC back in your budget${"transaction" in back && back.transaction ? `  ${txLink(back.transaction)}` : ""}`));
        }
        if (a.error) throw new Error(a.error);
        return;
      }
    }
    case "talk": {
      const b = new Buyer(connect(deployment()));
      b.who = "You";
      return talk(b, positionals[0], v.max);
    }
    case "run": {
      const [command, folder = "."] = positionals;
      if (!command) throw new Error('Name the command, and the folder it needs: jari run "node --test" .');
      const b = new Buyer(connect(deployment()));
      const { files, left } = packFolder(folder);
      const { agent, program } = await b.runnerFor({ files, run: command, ...(v.secs ? { secs: Number(v.secs) } : {}) });
      if (!v.json) line(dim(`${Object.keys(files).length} files go to ${agent.card.name}${left.length ? `, ${left.length} stay here` : ""}`));
      const limit = await b.setLimit(agent.id, v.max ?? "0.03");
      const run = await b.ask(agent.id, JSON.stringify(program));
      process.once("SIGINT", () => void b.stop(run));
      let shown = 0;
      for (;;) {
        const a = await b.read(run, v.json ? 60_000 : 400);
        if (!("output" in a)) throw new Error(`${a.agent} doesn't run programs.`);
        if (!v.json) {
          process.stdout.write(plain(a.output.slice(shown)));
          shown = a.output.length;
        }
        if (a.state === "running") continue;
        const back = await b.takeBack(agent.id).catch((e: Error) => ({ error: e.message }));
        if (v.json) console.log(JSON.stringify({ ...a, limit, settled: back }));
        else {
          line();
          line(`${bold(`${a.cost_usdc} USDC`)}  ${dim(a.ended ?? "")}`);
          line("error" in back ? red(back.error) : dim(`${back.back_usdc} USDC back in your budget${"transaction" in back && back.transaction ? `  ${txLink(back.transaction)}` : ""}`));
        }
        if (a.error) throw new Error(a.error);
        process.exitCode = a.exit_code ?? 1;
        return;
      }
    }
    case "budget": {
      if (v.page) {
        const { url } = await budgetPage(new Buyer(connect(deployment()), undefined, undefined, true));
        console.log(`Open this private link locally. Stop with Ctrl+C.\n${url}`);
        return;
      }
      const b = new Buyer(connect(deployment()));
      if (v.revoke || v.sweep) {
        const s = await (v.revoke ? b.revoke() : b.sweep());
        return line(`${s.text}${s.tx ? `  ${txLink(s.tx)}` : ""}`);
      }
      if (v["allow-jobs"]) {
        const s = await b.allowJobs();
        return line(`${s.text}${s.tx ? `  ${txLink(s.tx)}` : ""}`);
      }
      const s = await b.status();
      line(`${bold(`${s.in_it_usdc} USDC`)}  ${dim(s.revoked ? "revoked" : "in the budget")}`);
      for (const l of s.limits) line(`${l.agent}: ${l.left_usdc} of ${l.limit_usdc} USDC left`);
      return;
    }
    case "record": {
      const c = connect(deployment());
      const show = (o: unknown) => console.log(JSON.stringify(o, null, 2));
      if (v.json) return show(await (positionals[0] ? record(c, positionals[0]) : records(c)));
      if (!positionals[0]) {
        for (const r of await records(c)) line(`${bold(r.agent)}  ${dim(`${r.job.replace(/\.$/, "")}. ${r.calls} calls${"result_percent" in r ? `, ${r.result_percent}%` : ""}${"usdc_per_call" in r ? `, ${r.usdc_per_call} USDC for one call` : ""}`)}`);
        return;
      }
      const r = await record(c, positionals[0]);
      line(`${bold(`${r.result_percent}%`)}  ${dim(`after ${r.calls} calls: ${r.won} won, ${r.lost} lost, ${r.missed} missed`)}`);
      line(r.good_or_lucky.answer);
      return;
    }
    case "purse": {
      const b = new Buyer(connect(deployment()));
      const say = (s: Step) => line(`${s.text}${s.tx ? `  ${txLink(s.tx)}` : ""}`);
      if (v.back) return say(await b.purseBack());
      if (positionals[0]) return b.purse(positionals[0], say);
      return line(`${bold(`${fromUnits(await b.inPurse())} USDC`)}  ${dim("in the purse")}`);
    }
    case "call": {
      if (!positionals[0]) throw new Error("Name the trading agent: jari call trend");
      const got = await new Buyer(connect(deployment())).buyCall(positionals[0], v.max ?? "0.05");
      if (v.json) return console.log(JSON.stringify(got, null, 2));
      line(`${bold(`${got.coin} ${got.direction}`)}  ${dim(`call ${got.call}, ${got.size_usd} USD, from ${got.starts.slice(11, 16)} to ${got.ends.slice(11, 16)} UTC`)}`);
      if (got.reason) line(got.reason);
      line(`${bold(`${got.paid_usdc} USDC`)}  ${dim(got.note ?? "It is what was sealed on Stellar")}${got.transaction ? `  ${txLink(got.transaction)}` : ""}`);
      return;
    }
    case "agents": {
      const c = connect(deployment());
      const all = await owners(c);
      for (const { url, info: n } of all) {
        line(`${bold(n.name)}  ${dim(`${short(n.owner)}  ${url}`)}`);
        for (const a of n.agents) line(`  ${a.state === "online" ? "●" : dim("○")} ${a.name}  ${dim(a.state === "online" ? a.trades ? `${a.job}. A call every ${a.trades.every / 60} min, for the people who rent it` : `${a.job}. ${a.runs ? `${fromUnits(BigInt(a.unitPrice) * 60n)} USDC a minute` : `${fromUnits(BigInt(a.unitPrice) * 10n)} USDC for 100 words, counted in tens`}${seatsFree(a.seats)}` : (a.reason ?? "offline"))}`);
      }
      if (!all.length) line("Nobody is online. Put yours online: jari start");
      return;
    }
    case "earnings": {
      const c = connect(deployment());
      const me = ownerKey().publicKey();
      const [subs, n] = await Promise.all([c.market.allSubs(), c.market.channelCount()]);
      const seats = subs.filter((s) => s.provider === me).reduce((sum, s) => sum + s.pricePerPeriod * BigInt(Object.keys(s.claimed).length), 0n);
      const channels = (await c.market.channels(Array.from({ length: Number(n) }, (_, i) => i))).filter((ch) => ch.payee === me);
      const words = channels.reduce((sum, ch) => sum + ch.settled, 0n);
      const single = soldCalls().reduce((sum, s) => sum + BigInt(s.amount), 0n);
      line(`${bold(`${fromUnits(seats + words + single)} USDC`)}  ${dim(`${fromUnits(seats)} from seats, ${fromUnits(words)} by the word, ${fromUnits(single)} for single calls`)}`);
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
