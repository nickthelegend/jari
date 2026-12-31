#!/usr/bin/env node
/**
 * Jari for other AI agents, over MCP (stdio): find an agent, set a limit, ask, stop, take the rest back.
 *
 * `jari connect` or the tool set_up makes the budget contract the money comes from. The key used here can only put limits
 * on agents, inside that budget.
 */
import { readFileSync } from "node:fs";
import { Buyer } from "@jari/cli/buyer";
import { doWork } from "@jari/cli/work";
import { connect, type Deployment } from "@jari/sdk";
import { serve } from "./serve.js";

if (process.env.JARI_MCP_TOOLS === "earlier") await import("./earlier.js");
else {
  const buyer = new Buyer(connect(JSON.parse(readFileSync(process.env.JARI_DEPLOYMENT ?? new URL("../../../deployments/testnet.json", import.meta.url), "utf8")) as Deployment), undefined, undefined, process.argv[2] === "--owner");
  // give_work starts this file again with "work <id>", so that the work goes on by itself
  if (process.argv[2] === "work" && process.argv[3]) await doWork(buyer, process.argv[3]);
  else await serve(buyer, "0.5.0");
}
