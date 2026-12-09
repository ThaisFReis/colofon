import "./caatinga-polyfills.js";
export { Client } from "./client.js";
export * from "./types.js";

export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CAYDM7SBTM5RRQV5W3C4ZLMU7JNENS4JUA5QFDPQ54X6EXNCPRIZ3KYY",
  },
} as const;