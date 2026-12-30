import { Address, Networks, TransactionBuilder, scValToNative } from "@stellar/stellar-sdk";
import { BudgetClient, horizonTx, toUnits, type Jari } from "../packages/sdk/src/index.ts";
import { movedIn } from "./record-split.ts";

/** Read the signed invocations from Horizon even after RPC drops the events. */
export async function verifyRules(p: Jari, d: any, check: (ok: boolean, what: string) => void) {
  const b = new BudgetClient(p.chain, d.budget.contract);
  const s = await b.status();
  const r = s.rules!;
  check(
    s.revoked &&
      !!s.paused &&
      s.owner === d.budget.owner &&
      s.agent === d.budget.agent &&
      s.balance === 0n &&
      String(s.balance) === d.balance &&
      r.perHire === BigInt(d.rules.perHire) &&
      r.perDay === BigInt(d.rules.perDay) &&
      r.askAbove === BigInt(d.rules.askAbove) &&
      r.ends === BigInt(d.rules.ends) &&
      r.allowed.length === 1 &&
      r.allowed[0].id === d.rules.allowed[0].id &&
      r.allowed[0].owner === d.rules.allowed[0].owner &&
      String(r.allowed[0].plan) === d.rules.allowed[0].plan,
    "Rules, owner, pause and close match the budget on Stellar",
  );
  const steps = ["set_rules", "hire", "ask_owner", "approve_request", "hire", "pause", "close"];
  const signed = await Promise.all(
    [3, 4, 6, 7, 8, 10, 11].map(async (i) => {
      const t = (await horizonTx(d.txs[i].hash)) as any;
      const outer = TransactionBuilder.fromXDR(t.envelope_xdr, Networks.TESTNET);
      const tx = "innerTransaction" in outer ? outer.innerTransaction : outer;
      const op = tx.operations[0];
      if (op.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") throw new Error("Expected a signed budget call.");
      const call = op.func.invokeContract;
      return { source: tx.source, contract: Address.fromScAddress(call.contractAddress).toString(), fn: call.functionName.toString(), args: call.args, ledger: t.ledger };
    }),
  );
  check(
    signed.every((x, i) => x.contract === b.id && x.fn === steps[i] && x.source === ([1, 2, 4].includes(i) ? s.agent : s.owner) && (!i || x.ledger > signed[i - 1].ledger)),
    "Agent requested, owner approved, agent hired, owner paused and closed in order",
  );
  check(
    signed[2].args[0].toXDR("base64") === signed[4].args[0].toXDR("base64") && [signed[3].args[0], signed[4].args[1]].every((x) => String(scValToNative(x)) === d.hires[1].request),
    "The approved request and executed hire match byte for byte",
  );
  const channels = await p.market.channels(d.hires.map((h: any) => BigInt(h.channel)));
  const paid = channels.reduce((n, c) => n + c.settled, 0n);
  check(
    channels.length === 2 &&
      channels[0].id !== channels[1].id &&
      channels.every(
        (c, i) =>
          c.payer === b.id &&
          c.payee === r.allowed[0].owner &&
          c.plan === r.allowed[0].plan &&
          c.status === "Closed" &&
          c.settled === c.deposit &&
          String(c.deposit) === d.hires[i].amount &&
          c.deposit > r.askAbove === Boolean(i),
      ),
    "Both hires paid the listed provider, one above the threshold",
  );
  const credit = async (hash: string, who: string, amount: string) =>
    (await movedIn(hash, true)).some((x) => x.who === who && !x.usdc.startsWith("-") && toUnits(x.usdc) === BigInt(amount));
  check(
    paid === BigInt(d.paid) &&
      paid + s.balance + BigInt(d.returned) === BigInt(d.budget.funded) &&
      (await credit(d.budget.fundTx.hash, b.id, d.budget.funded)) &&
      (await credit(d.txs[11].hash, s.owner, d.returned)),
    "Test USDC funded equals paid plus remaining plus returned",
  );
}
