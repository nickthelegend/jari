/**
 * Contract error names, copied from packages/contracts/ERRORS.md (codes are
 * stable and never reused). A unit test re-reads ERRORS.md and checks this
 * table against it, so the two cannot drift.
 */
export type ContractKind = "registry" | "escrow" | "intents" | "market" | "budget" | "referee" | "record" | "split" | "bond" | "gain" | "court";

export const ERRORS: Record<ContractKind, Record<number, string>> = {
  registry: { 1: "BadRole", 2: "NotReporter", 3: "BadField", 4: "NegativeAmount", 5: "RoleFull", 6: "BadText" },
  escrow: {
    1: "NotFound", 2: "BadAmount", 3: "BadDeadline",
    10: "BadMilestones", 11: "BadKind", 12: "BadVerifiers", 13: "BadIndex", 14: "NotBuyer", 15: "NotProvider",
    16: "JobNotOpen", 17: "OutOfOrder", 18: "PastDeadline", 19: "NotDelivered", 20: "WrongKind", 21: "NotVerifier",
    22: "AlreadyAttested", 23: "ReviewOpen", 24: "NotExpired", 25: "NothingToRefund",
    30: "TaskNotOpen", 31: "NotOwner", 32: "RepTooLow", 33: "AlreadyClaimed", 34: "NotClaimed", 35: "TooManyWorkers",
    36: "TooManySubmissions", 37: "SubNotPending", 38: "NotRejected", 39: "WindowClosed", 40: "WindowOpen",
    41: "NotDisputed", 42: "NotArbiter", 43: "NotWorker", 44: "RejectionPending",
    50: "NotLocked", 51: "BadKey", 52: "PurchaseExpired",
  },
  intents: {
    1: "NotFound", 2: "BadAmount", 3: "BadPath", 4: "BadBps", 5: "BadWindow", 6: "NotOpen", 7: "NotSolver",
    8: "BidWindowClosed", 9: "BelowSignedMin", 10: "BidTooLow", 11: "TooManyBids", 12: "NotWinner", 13: "TooEarly",
    14: "FillWindowClosed", 15: "LegsMismatch", 16: "BadRoute", 17: "BelowReference", 18: "BelowBid", 19: "HasBids",
    20: "NotUser", 21: "NotParty", 22: "BadState", 23: "NoBlendFactory", 24: "NotBlendPool",
  },
  market: {
    1: "NotFound", 2: "BadAmount", 3: "BadPlan", 4: "BadPeriods", 5: "NotProvider", 6: "NotSubscriber", 7: "BadPeriod",
    8: "PeriodNotStarted", 9: "AlreadyClaimed", 10: "NotActive", 11: "NotResellable", 12: "NotReseller",
    13: "TokenMismatch", 14: "NotPayee", 15: "NotPayer", 16: "ChannelClosed", 17: "Stale", 18: "OverDeposit",
    19: "OverPrice", 20: "AllocationExhausted", 21: "Closing", 22: "NotClosing", 23: "TooEarly", 24: "BadWait",
  },
  budget: {
    1: "Revoked", 2: "CapPerDay", 3: "CapPerProvider", 4: "CapPerKind", 5: "KindNotAllowed", 6: "BadAmount",
    7: "BadCaps", 8: "BadTarget", 9: "NotPulled", 10: "NotRevoked", 11: "TooManyChannels", 12: "BadReturn",
    13: "Paused", 14: "Ended", 15: "PerHire", 16: "NotAllowed", 17: "AskFirst", 18: "BadRequest", 19: "QueueFull", 20: "NoPlan",
  },
  record: {
    1: "NotFound", 2: "BadNumber", 3: "BadIndex", 4: "BadSize", 5: "BadHold", 6: "TooManyOpen", 7: "NoneOpen",
    8: "NotEnded", 9: "TooLate", 10: "BadSeal", 11: "NoPrice", 12: "NothingMissed",
  },
  split: {
    1: "NotFound", 2: "BadSeats", 3: "BadTime", 4: "Full", 5: "TooLate", 6: "AlreadyIn", 7: "NotIn", 8: "Running",
    9: "NotRunning", 10: "AlreadyTaken", 11: "NotForSale",
  },
  bond: {
    1: "NotFound", 2: "BadAmount", 3: "NotFree", 4: "BadPlan", 5: "NoCover", 6: "TooManyOpen", 7: "WornOut",
    8: "NoneOpen", 9: "NotEnded", 10: "BadSeal", 11: "NotOpened", 12: "NothingMissed", 13: "Running", 14: "NotHeard",
  },
  gain: {
    1: "NotFound", 2: "BadOffer", 3: "NotOffered", 4: "NotReady", 5: "TooManyOpen", 6: "NoneOpen", 7: "NotEnded",
    8: "BadSeal", 9: "NoPrice", 10: "Running", 11: "Unproven", 12: "BadNext", 13: "Settled",
  },
  court: {
    1: "NotFound", 2: "BadAmount", 3: "BadJob", 4: "OwnAgent", 5: "Exists", 6: "NotFree", 7: "TooFew",
    8: "WrongStep", 9: "TooLate", 10: "TooEarly", 11: "BadAnswer", 12: "BadRound", 13: "NotVoter", 14: "Voted",
    15: "BadSeal", 16: "OnList", 17: "ListFull",
  },
  referee: { 1: "BadTask", 2: "BadAnswer", 3: "NoTask", 4: "NoAnswer", 5: "AlreadyFiled", 6: "HashMismatch", 7: "NotReferee" },
};

export function errorName(kind: ContractKind, code: number): string | undefined {
  return ERRORS[kind][code];
}

/** A contract call that failed, with the decoded error when one is known. */
export class JariError extends Error {
  constructor(
    message: string,
    readonly detail: {
      /** Contract that raised the error (from the diagnostic events), if known. */
      contract?: string;
      /** Jari contract kind of `contract`, if it is one of ours. */
      kind?: ContractKind;
      /** Contract error code (Error(Contract, #code)). */
      code?: number;
      /** Name from ERRORS.md, when the contract is a Jari contract. */
      name?: string;
      /** Raw host error text. */
      raw?: string;
      /** "simulation" or "chain". */
      stage?: "simulation" | "fee" | "send" | "chain";
      hash?: string;
      ledger?: number;
      /** The fee set aside for storage rent was too small when the tx ran. */
      feeShort?: boolean;
      /** It was sent, and the ledger hasn't said yet what became of it. The same call again looks for this one first. */
      unsure?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "JariError";
  }
}
