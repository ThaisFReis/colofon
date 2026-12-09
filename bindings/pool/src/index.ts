import "./caatinga-polyfills.js";
export { Client } from "./client.js";
export * from "./types.js";

export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CCZ5PDFR6ITZYQBG4EUI2NLTYLRSQMADWH5CQGZAQD4QWJQH72VSS74N",
  },
} as const;