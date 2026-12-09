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
    // Shielded pool verifiers (circuits note_withdraw and note_exit), same
    // Caatinga-generated code as `verifier`, each with its own embedded key.
    note_verifier: {
      path: "./contracts/note_verifier",
      wasm: "./contracts/note_verifier/target/wasm32v1-none/release/note_verifier.wasm",
      deployArgs: { admin: "${source.address}" }
    },
    exit_verifier: {
      path: "./contracts/exit_verifier",
      wasm: "./contracts/exit_verifier/target/wasm32v1-none/release/exit_verifier.wasm",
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
    },
    // Shielded pool for TUSDC (testnet asset, issuer without clawback, checked
    // by scripts/pool-asset-check.sh). Reads plan state from the Trigger and
    // the Registry; never called by them, so no wiring is needed.
    // compliance: the account that carries out court orders (separate from
    // admin). unit: 10^7 base units per TUSDC. clawback_delay: seconds a note
    // must stay frozen before a clawback (short on testnet; days on mainnet).
    pool: {
      path: "./contracts/pool",
      wasm: "./contracts/pool/target/wasm32v1-none/release/pool.wasm",
      dependsOn: ["registry", "trigger", "note_verifier", "exit_verifier"],
      deployArgs: {
        admin: "${source.address}",
        compliance: "GAT6TK4KIF36IAMQBJ67A6TDCV4TCMLVFW7YJG6RXV4TV6UX6MPFMODV",
        token: "CCXRUYQF4IL4UUKYSGI5AGSEEALQACUMGLXYI2BVV3HTPWX7EJQUSJ73",
        registry: "${contracts.registry.contractId}",
        trigger: "${contracts.trigger.contractId}",
        note_verifier: "${contracts.note_verifier.contractId}",
        exit_verifier: "${contracts.exit_verifier.contractId}",
        unit: "10000000",
        clawback_delay: "120"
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
      },
      note_withdraw: {
        path: "./circuits/note_withdraw",
        protocol: "groth16",
        curve: "bls12381",
        verifierContract: "note_verifier"
      },
      note_exit: {
        path: "./circuits/note_exit",
        protocol: "groth16",
        curve: "bls12381",
        verifierContract: "exit_verifier"
      }
    }
  }
});
