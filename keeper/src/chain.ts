// Acesso à rede: leitura por simulação, envio de transações com retentativas e
// leitura de eventos. Classifica os erros para o keeper decidir o que repetir:
//   - ContractError: a regra do contrato recusou (ex.: #305 TooEarly). Repetir
//     a mesma chamada não muda nada; o keeper reavalia no próximo ciclo.
//   - qualquer outro erro (rede, RPC fora do ar, timeout): repetido com backoff.
import {
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type { Log } from "./log.ts";

/** Erro que não adianta repetir. */
export class FinalError extends Error {}

export class ContractError extends FinalError {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** Prazo de validade das transações do keeper. Depois dele, uma transação
 *  enviada e não encontrada não pode mais entrar na rede: é seguro reenviar. */
const TX_TIMEOUT_SECS = 60;

/** Extrai `Error(Contract, #n)` da mensagem de erro do host. */
export function contractErrorCode(err: unknown): number | undefined {
  const m = String((err as any)?.message ?? err).match(/Error\(Contract, #(\d+)\)/);
  return m ? Number(m[1]) : undefined;
}

export type RetryOptions = { attempts: number; baseMs: number; maxMs: number };

/** Backoff exponencial com jitter. Não repete ContractError. */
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

  /** Leitura sem assinatura (simulação). */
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

  /**
   * Envia uma chamada assinada pelo keeper e espera o resultado.
   *
   * Depois que a rede aceita a transação, as retentativas acompanham o mesmo
   * hash em vez de reenviar: uma falha ao ler o resultado não pode gerar um
   * segundo envio. Só reenvia se a transação expirou sem entrar no ledger.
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
        if (res.status === "ERROR") throw new Error(`${method}: envio recusado`);
        sent = { hash: res.hash, at: Date.now() };
        this.log.info("tx_sent", { method, contract: contractId, tx: res.hash });
      }
      const done = await this.server.pollTransaction(sent.hash, { attempts: 20 });
      if (done.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { hash: sent.hash, fee: feeCharged(done) };
      }
      if (done.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new FinalError(`${method}: transação ${sent.hash} falhou no ledger`);
      }
      // NOT_FOUND: ainda não entrou. Se já passou o prazo de validade, nunca vai entrar.
      const hash = sent.hash;
      if (Date.now() - sent.at > (TX_TIMEOUT_SECS + 10) * 1000) sent = undefined;
      throw new Error(`${method}: transação ${hash} ainda não encontrada`);
    }, this.log);
  }

  async latestLedger(): Promise<number> {
    return withRetry("getLatestLedger", async () => (await this.server.getLatestLedger()).sequence, this.log);
  }

  /** Eventos dos contratos a partir de um cursor (ou ledger inicial). */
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
        };
      });
      return { events, cursor: res.cursor as string, latestLedger: res.latestLedger as number };
    }, this.log);
  }
}

/** Taxa cobrada, lida do resultado; nunca lança (é só informação). */
function feeCharged(done: unknown): string {
  try {
    const r: any = (done as any).resultXdr;
    const fc = typeof r?.feeCharged === "function" ? r.feeCharged() : r?.feeCharged;
    return fc === undefined ? "?" : fc.toString();
  } catch {
    return "?";
  }
}
