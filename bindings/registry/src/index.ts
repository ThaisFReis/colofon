import "./caatinga-polyfills.js";
export { Client } from "./client.js";
export * from "./types.js";

export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CD3AQYHS32SURRBX4GIKWYOVUI4QTU5DIPTJ2JZGXNYZTC73LSVJTAK5",
  },
} as const;