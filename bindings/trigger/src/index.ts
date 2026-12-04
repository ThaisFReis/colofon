import "./caatinga-polyfills.js";
export { Client } from "./client.js";
export * from "./types.js";

export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CAH2M3HZZSVSWIF35LXII3IQCOWGY3DRQKHQNJAMNCKCZNRTXTKZVZ4A",
  },
} as const;