import "./caatinga-polyfills.js";
export { Client } from "./client.js";
export * from "./types.js";

export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CADCS53YMVYJ2QH75R7LIZLMVF7GMMMPJRZEQ4RGLTG6WL5T3FG6JONT",
  },
} as const;