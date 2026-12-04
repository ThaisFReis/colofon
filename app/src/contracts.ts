// Contract reads through the Caatinga client: contract IDs come from
// caatinga.artifacts.json and arguments and results are typed by the generated
// bindings. Signing stays in chain.ts, which journals each transaction.
import { createCaatingaClient } from '@caatinga/client';
import type { CaatingaArtifacts } from '@caatinga/core/browser';
import artifacts from '../../caatinga.artifacts.json';
import * as registry from '../../bindings/registry/src/index.ts';
import * as trigger from '../../bindings/trigger/src/index.ts';
import * as vault from '../../bindings/vault/src/index.ts';
import { toPlan, type BindingPlan, type Plan, type Proposal, type Status, type Vault } from './domain';

export const RPC_URL = import.meta.env?.VITE_RPC_URL || 'https://soroban-testnet.stellar.org';
const client = createCaatingaClient({
  network: { name: 'testnet', rpcUrl: RPC_URL, networkPassphrase: 'Test SDF Network ; September 2015' },
  artifacts: artifacts as unknown as CaatingaArtifacts,
  contracts: { registry: { binding: registry }, trigger: { binding: trigger }, vault: { binding: vault } },
});

export async function readPlan(id: bigint): Promise<Plan> {
  try {
    return toPlan(await client.contract('registry').read<BindingPlan>('get_plan', { plan_id: id }));
  } catch (error) {
    // The client drops the contract error number when the Rust variant has no doc comment
    // (see docs/friction-log.md). A missing plan is the only error `get_plan` returns.
    if ((error as { code?: string }).code === 'CAATINGA_XDR_RESULT_FAILED') throw new Error('Error(Contract, #202)', { cause: error });
    throw error;
  }
}

export function readLifecycle(id: bigint) {
  const args = { plan_id: id };
  return Promise.all([
    client.contract('trigger').read<Status>('state', args),
    client.contract('vault').read<Vault>('plan_state', args),
    client.contract('trigger').read<Proposal | null | undefined>('estate_proposal', args),
    client.contract('trigger').read<[string, Uint8Array] | null | undefined>('estate_of', args),
  ]);
}

export const isNullifierUsed = (id: bigint, nullifier: bigint) =>
  client.contract('vault').read<boolean>('is_nullifier_used', { plan_id: id, nullifier });
