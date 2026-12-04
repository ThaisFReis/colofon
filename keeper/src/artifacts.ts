// Contract IDs come from caatinga.artifacts.json, never from hardcoded values.
// The file is reread every cycle and whenever it changes on disk (fs.watch): a
// `ctg upgrade` (same ID, new wasmHash) or `ctg deploy --upgrade` (new ID)
// takes effect without restarting the service.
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
    if (!this.contracts) throw new Error("artifacts not loaded yet");
    return this.contracts;
  }

  /** Rereads the file. An invalid or incomplete file keeps the previous version. */
  reload(): ArtifactChange[] {
    let next: Contracts;
    try {
      const raw = JSON.parse(readFileSync(this.path, "utf8"));
      const entries = raw?.networks?.[this.network]?.contracts ?? {};
      for (const name of REQUIRED) {
        if (!entries[name]?.contractId) throw new Error(`contract "${name}" missing on network ${this.network}`);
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
   * Reloads when the file changes. Watches the directory, not the file: an
   * atomic write (new file + rename) swaps the inode and a watch on the file
   * would stop firing.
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
