import "./caatinga-polyfills.js";
export { Client } from "./client.js";
export * from "./types.js";

export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CBGZCVYTHFZKHUU5LS7EZPZZ6BQV7BWWYBSLQKMFGOYQTR6DILBPJV7H",
  },
} as const;