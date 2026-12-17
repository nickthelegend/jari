import { TESTNET } from "./network.js";

export const explorer = {
  tx: (hash: string, base: string = TESTNET.explorer) => `${base}/tx/${hash}`,
  contract: (id: string, base: string = TESTNET.explorer) => `${base}/contract/${id}`,
  account: (id: string, base: string = TESTNET.explorer) => `${base}/account/${id}`,
  ledger: (seq: number, base: string = TESTNET.explorer) => `${base}/ledger/${seq}`,
};
