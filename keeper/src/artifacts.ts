// IDs dos contratos vêm de caatinga.artifacts.json, nunca de valores fixos.
// O arquivo é relido a cada ciclo e quando muda no disco (fs.watch): um
// `ctg upgrade` (mesmo ID, wasmHash novo) ou `ctg deploy --upgrade` (ID novo)
// passa a valer sem reiniciar o serviço.
import { readFileSync, watch } from "node:fs";
import { basename, dirname } from "node:path";
import type { Log } from "./log.ts";

export type ContractRef = { contractId: string; wasmHash: string; deployedAt?: string };
export type Contracts = Record<"registry" | "trigger" | "vault", ContractRef> & { verifier?: ContractRef };
export type ArtifactChange = {
  at: string;
  contract: string;
  kind: "wasm_upgraded" | "contract_id_changed" | "loaded";
  from?: string;
  to: string;
};

const REQUIRED = ["registry", "trigger", "vault"] as const;

export class Artifacts {
  private contracts: Contracts | undefined;
  readonly changes: ArtifactChange[] = [];

  private readonly path: string;
  private readonly network: string;
  private readonly log: Log;

  constructor(path: string, network: string, log: Log) {
    this.path = path;
    this.network = network;
    this.log = log;
  }

  get current(): Contracts {
    if (!this.contracts) throw new Error("artefatos ainda não carregados");
    return this.contracts;
  }

  /** Relê o arquivo. Um arquivo inválido ou incompleto mantém a versão anterior. */
  reload(): ArtifactChange[] {
    let next: Contracts;
    try {
      const raw = JSON.parse(readFileSync(this.path, "utf8"));
      const entries = raw?.networks?.[this.network]?.contracts ?? {};
      for (const name of REQUIRED) {
        if (!entries[name]?.contractId) throw new Error(`contrato "${name}" ausente na rede ${this.network}`);
      }
      next = Object.fromEntries(
        Object.entries(entries).map(([k, v]: [string, any]) => [
          k,
          { contractId: v.contractId, wasmHash: v.wasmHash, deployedAt: v.deployedAt },
        ]),
      ) as Contracts;
    } catch (err) {
      this.log.warn("artifacts_reload_failed", { path: this.path, error: String(err) });
      if (!this.contracts) throw err;
      return [];
    }

    const found: ArtifactChange[] = [];
    const at = new Date().toISOString();
    for (const [name, ref] of Object.entries(next) as [string, ContractRef][]) {
      const prev = this.contracts?.[name as keyof Contracts];
      if (!prev) {
        if (this.contracts) found.push({ at, contract: name, kind: "loaded", to: ref.contractId });
      } else if (prev.contractId !== ref.contractId) {
        found.push({ at, contract: name, kind: "contract_id_changed", from: prev.contractId, to: ref.contractId });
      } else if (prev.wasmHash !== ref.wasmHash) {
        found.push({ at, contract: name, kind: "wasm_upgraded", from: prev.wasmHash, to: ref.wasmHash });
      }
    }
    if (!this.contracts) {
      this.log.info("artifacts_loaded", { network: this.network, contracts: next });
    }
    for (const c of found) this.log.info("artifact_change", c);
    this.changes.push(...found);
    this.contracts = next;
    return found;
  }

  /**
   * Recarrega quando o arquivo muda. Observa o diretório, não o arquivo: uma
   * escrita atômica (novo arquivo + rename) troca o inode e um watch no
   * arquivo pararia de disparar.
   */
  watch(): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const file = basename(this.path);
    watch(dirname(this.path), (_event, name) => {
      if (name !== file) return;
      clearTimeout(timer);
      timer = setTimeout(() => this.reload(), 200);
    });
  }
}
