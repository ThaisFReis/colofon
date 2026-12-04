import { defineConfig } from "@caatinga/core";

export default defineConfig({
  project: "heranca",
  defaultNetwork: "testnet",
  contracts: {
    verifier: {
      path: "./contracts/verifier",
      wasm: "./contracts/verifier/target/wasm32v1-none/release/verifier.wasm",
      // The verifier's constructor stores the account allowed to call upgrade();
      // `ctg deploy --source <identity>` fills in that identity's address.
      deployArgs: { admin: "${source.address}" }
    },
    registry: {
      path: "./contracts/registry",
      wasm: "./contracts/registry/target/wasm32v1-none/release/registry.wasm",
      deployArgs: { admin: "${source.address}" }
    },
    // Graph order: registry, verifier → vault → trigger.
    // Acyclic edges go through the constructor; the two that close a cycle
    // (Registry → Trigger and Vault → Trigger) go through `ctg wire` below.
    vault: {
      path: "./contracts/vault",
      wasm: "./contracts/vault/target/wasm32v1-none/release/vault.wasm",
      dependsOn: ["registry", "verifier"],
      deployArgs: {
        admin: "${source.address}",
        registry: "${contracts.registry.contractId}",
        verifier: "${contracts.verifier.contractId}"
      }
    },
    trigger: {
      path: "./contracts/trigger",
      wasm: "./contracts/trigger/target/wasm32v1-none/release/trigger.wasm",
      dependsOn: ["registry", "vault"],
      deployArgs: {
        admin: "${source.address}",
        registry: "${contracts.registry.contractId}",
        vault: "${contracts.vault.contractId}"
      }
    }
  },
  // `ctg wire`: closes the cycles. The leading "\\" is a workaround so Caatinga 3.14
  // does not treat the C... ID as an identity alias (docs/friction-log.md, item 8).
  postDeploy: [
    { contract: "registry", method: "set_trigger", args: { trigger: "\\${contracts.trigger.contractId}" } },
    { contract: "vault", method: "set_trigger", args: { trigger: "\\${contracts.trigger.contractId}" } }
  ],
  postDeployRead: [
    { contract: "registry", method: "trigger", expect: { matcher: "contains", value: "${contracts.trigger.contractId}" } },
    { contract: "vault", method: "links", expect: { matcher: "contains", value: "${contracts.trigger.contractId}" } },
    { contract: "trigger", method: "vault", expect: { matcher: "contains", value: "${contracts.vault.contractId}" } }
  ],
  // `ctg smoke`: expect as a string because Caatinga 3.14's smoke does not resolve
  // placeholders in the { matcher, value } form (docs/friction-log.md, item 14).
  smoke: {
    reads: [
      { contract: "registry", method: "trigger", expect: '"${contracts.trigger.contractId}"' },
      { contract: "trigger", method: "vault", expect: '"${contracts.vault.contractId}"' },
      { contract: "trigger", method: "registry", expect: '"${contracts.registry.contractId}"' }
    ]
  },
  // TypeScript bindings for the contracts (`ctg generate`), used by the keeper and
  // the frontend; `ctg status --strict` requires them to be up to date.
  frontend: {
    bindingsOutput: "./bindings"
  },
  networks: {
    testnet: {
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015"
    },
    mainnet: {
      rpcUrl: "https://mainnet.sorobanrpc.com",
      networkPassphrase: "Public Global Stellar Network ; September 2015"
    }
  },
  zk: {
    circuits: {
      heir_membership: {
        path: "./circuits/heir_membership",
        protocol: "groth16",
        curve: "bls12381",
        verifierContract: "verifier"
      }
    }
  }
});
