// Network access: reads via simulation, transaction submission with retries,
// and event reading. Classifies errors so the keeper can decide what to retry:
//   - ContractError: a contract rule rejected the call (e.g. #305 TooEarly).
//     Repeating the same call changes nothing; the keeper re-evaluates next cycle.
//   - any other error (network, RPC down, timeout): retried with backoff.
import {
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type { Log } from "./log.ts";

/** An error that is pointless to retry. */
export class FinalError extends Error {}

export class ContractError extends FinalError {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** Validity window of the keeper's transactions. After it, a transaction that
 *  was sent but not found can no longer land on the network: resending is safe. */
const TX_TIMEOUT_SECS = 60;

/** Extracts `Error(Contract, #n)` from the host error message. */
export function contractErrorCode(err: unknown): number | undefined {
  const m = String((err as any)?.message ?? err).match(/Error\(Contract, #(\d+)\)/);
  return m ? Number(m[1]) : undefined;
}

export type RetryOptions = { attempts: number; baseMs: number; maxMs: number };

/** Exponential backoff with jitter. Does not retry ContractError. */
export async function withRetry<T>(
  what: string,
  fn: () => Promise<T>,
  log: Log,
  opts: RetryOptions = { attempts: 5, baseMs: 500, maxMs: 8_000 },
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof FinalError || attempt >= opts.attempts) throw err;
      const delay = Math.min(opts.maxMs, opts.baseMs * 2 ** (attempt - 1)) * (0.75 + Math.random() / 2);
      log.warn("retry", { what, attempt, delay_ms: Math.round(delay), error: String((err as any)?.message ?? err) });
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

export const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });

export type ChainEvent = {
  id: string;
  ledger: number;
  contractId: string;
  name: string;
  planId: bigint | null;
  data: unknown;
  txHash?: string;
  closedAt?: string;
};

export class Chain {
  readonly server: rpc.Server;
  readonly rpcUrl: string;
  readonly passphrase: string;
  readonly keypair: Keypair;
  private readonly log: Log;

  constructor(rpcUrl: string, passphrase: string, keypair: Keypair, log: Log) {
    this.rpcUrl = rpcUrl;
    this.passphrase = passphrase;
    this.keypair = keypair;
    this.log = log;
    this.server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
  }

  private async build(contractId: string, method: string, args: xdr.ScVal[]) {
    const account = await this.server.getAccount(this.keypair.publicKey());
    return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.passphrase })
      .addOperation(new Contract(contractId).call(method, ...args))
      .setTimeout(TX_TIMEOUT_SECS)
      .build();
  }

  /** Unsigned read (simulation). */
  async read<T = any>(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<T> {
    return withRetry(`read ${method}`, async () => {
      const sim = await this.server.simulateTransaction(await this.build(contractId, method, args));
      if (rpc.Api.isSimulationError(sim)) {
        const code = contractErrorCode(sim.error);
        if (code !== undefined) throw new ContractError(code, `${method}: #${code}`);
        throw new Error(`${method}: ${sim.error}`);
      }
      return scValToNative(sim.result!.retval) as T;
    }, this.log);
  }

  /** Simulates a call as the keeper without sending it. Returns the minimum resource fee; a contract rejection is a ContractError. */
  async simulate(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<{ minResourceFee: bigint }> {
    return withRetry(`simulate ${method}`, async () => {
      const sim = await this.server.simulateTransaction(await this.build(contractId, method, args));
      if (rpc.Api.isSimulationError(sim)) {
        const code = contractErrorCode(sim.error);
        if (code !== undefined) throw new ContractError(code, `${method}: #${code}`);
        throw new Error(`${method}: ${sim.error}`);
      }
      return { minResourceFee: BigInt(sim.minResourceFee ?? "0") };
    }, this.log);
  }

  /**
   * Sends a call signed by the keeper and waits for the result.
   *
   * Once the network accepts the transaction, retries follow the same hash
   * instead of resending: a failure while reading the result must not cause a
   * second send. It only resends if the transaction expired without landing
   * in the ledger.
   */
  async invoke(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<{ hash: string; fee: string }> {
    let sent: { hash: string; at: number } | undefined;
    return withRetry(`invoke ${method}`, async () => {
      if (!sent) {
        let tx;
        try {
          tx = await this.server.prepareTransaction(await this.build(contractId, method, args));
        } catch (err) {
          const code = contractErrorCode(err);
          if (code !== undefined) throw new ContractError(code, `${method}: #${code}`);
          throw err;
        }
        tx.sign(this.keypair);
        const res = await this.server.sendTransaction(tx);
        if (res.status === "ERROR") throw new Error(`${method}: submission rejected`);
        sent = { hash: res.hash, at: Date.now() };
        this.log.info("tx_sent", { method, contract: contractId, tx: res.hash });
      }
      const done = await this.server.pollTransaction(sent.hash, { attempts: 20 });
      if (done.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { hash: sent.hash, fee: feeCharged(done) };
      }
      if (done.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new FinalError(`${method}: transaction ${sent.hash} failed in the ledger`);
      }
      // NOT_FOUND: not in yet. If the validity window has passed, it never will be.
      const hash = sent.hash;
      if (Date.now() - sent.at > (TX_TIMEOUT_SECS + 10) * 1000) sent = undefined;
      throw new Error(`${method}: transaction ${hash} not found yet`);
    }, this.log);
  }

  /** The ledger keys that hold a contract: its instance and its code. Reads the code hash from the instance entry. */
  private async contractKeys(contractId: string): Promise<{ keys: xdr.LedgerKey[]; liveUntil: number }> {
    const instanceKey = new Contract(contractId).getFootprint();
    const res = await this.server.getLedgerEntries(instanceKey);
    const entry = res.entries[0];
    if (!entry) throw new Error(`contract ${contractId} has no instance entry (archived or unknown)`);
    const executable: any = (entry.val as any).contractData.val.instance.executable;
    if (!executable?.wasmHash) throw new Error(`contract ${contractId} does not run a WASM file`);
    const codeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: executable.wasmHash }));
    const code = (await this.server.getLedgerEntries(codeKey)).entries[0];
    if (!code) throw new Error(`contract ${contractId} has no code entry (archived)`);
    // Without a reported TTL there is nothing to compare: fail instead of guessing, a renewal costs real XLM.
    if (!entry.liveUntilLedgerSeq || !code.liveUntilLedgerSeq) throw new Error(`contract ${contractId}: the network did not report a TTL`);
    return { keys: [instanceKey, codeKey], liveUntil: Math.min(entry.liveUntilLedgerSeq, code.liveUntilLedgerSeq) };
  }

  /** Ledger until which both the instance and the code of a contract stay live (the lower of the two). */
  async contractLiveUntil(contractId: string): Promise<number> {
    return withRetry("contractLiveUntil", async () => (await this.contractKeys(contractId)).liveUntil, this.log);
  }

  /**
   * Renews the instance and the code of a contract up to `extendTo` ledgers from now. This is the native
   * `ExtendFootprintTtl` operation, the same as `stellar contract extend`: it needs no contract function,
   * so it works for the verifier, which has no `bump`.
   */
  async extendContract(contractId: string, extendTo: number): Promise<{ hash: string; fee: string }> {
    let sent: { hash: string; at: number } | undefined;
    return withRetry("extendContract", async () => {
      if (!sent) {
        const { keys } = await this.contractKeys(contractId);
        const account = await this.server.getAccount(this.keypair.publicKey());
        const raw = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.passphrase })
          .addOperation(Operation.extendFootprintTtl({ extendTo }))
          .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
          .setTimeout(TX_TIMEOUT_SECS)
          .build();
        const tx = await this.server.prepareTransaction(raw);
        tx.sign(this.keypair);
        const res = await this.server.sendTransaction(tx);
        if (res.status === "ERROR") throw new Error("extendContract: submission rejected");
        sent = { hash: res.hash, at: Date.now() };
        this.log.info("tx_sent", { method: "extend_footprint_ttl", contract: contractId, tx: res.hash });
      }
      const done = await this.server.pollTransaction(sent.hash, { attempts: 20 });
      if (done.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash: sent.hash, fee: feeCharged(done) };
      if (done.status === rpc.Api.GetTransactionStatus.FAILED) throw new FinalError(`extendContract: transaction ${sent.hash} failed in the ledger`);
      const hash = sent.hash;
      if (Date.now() - sent.at > (TX_TIMEOUT_SECS + 10) * 1000) sent = undefined;
      throw new Error(`extendContract: transaction ${hash} not found yet`);
    }, this.log);
  }

  async latestLedger(): Promise<number> {
    return withRetry("getLatestLedger", async () => (await this.server.getLatestLedger()).sequence, this.log);
  }

  /** Contract events from a cursor (or start ledger). */
  async events(contractIds: string[], from: { cursor?: string; startLedger?: number }) {
    return withRetry("getEvents", async () => {
      const res = await this.server.getEvents({
        ...(from.cursor ? { cursor: from.cursor } : { startLedger: from.startLedger! }),
        filters: [{ type: "contract", contractIds }],
        limit: 200,
      } as any);
      const events: ChainEvent[] = res.events.map((e: any) => {
        const topics = e.topic.map((t: xdr.ScVal) => scValToNative(t));
        return {
          id: e.id,
          ledger: e.ledger,
          contractId: typeof e.contractId === "string" ? e.contractId : e.contractId?.contractId?.() ?? String(e.contractId),
          name: String(topics[0]),
          planId: typeof topics[1] === "bigint" ? topics[1] : null,
          data: scValToNative(e.value),
          txHash: e.txHash,
          closedAt: e.ledgerClosedAt,
        };
      });
      return { events, cursor: res.cursor as string, latestLedger: res.latestLedger as number };
    }, this.log);
  }
}

/** Fee charged, read from the result; never throws (informational only). */
function feeCharged(done: unknown): string {
  try {
    const r: any = (done as any).resultXdr;
    const fc = typeof r?.feeCharged === "function" ? r.feeCharged() : r?.feeCharged;
    return fc === undefined ? "?" : fc.toString();
  } catch {
    return "?";
  }
}
