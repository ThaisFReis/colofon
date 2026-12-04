// Status API (read-only). The IDs shown come from the Caatinga artifacts.
import { createServer, type Server } from "node:http";
import { ContractError, u64 } from "./chain.ts";
import { decide, type Keeper, type PlanConfig, type PlanStatus } from "./keeper.ts";
import { json } from "./log.ts";

/** Registry and Trigger `PlanNotFound`. */
const NOT_FOUND_CODES = new Set([202, 302]);

type EstateProposal = { account: string; doc_hash: Uint8Array; approvals: string[]; ready_at: bigint };
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

type ApiRequest = { url?: string; method?: string };
type ApiResponse = { writeHead(code: number, headers: Record<string, string>): unknown; end(body: string): unknown };

// Export the same request handler used by the HTTP server so routes can be
// verified without opening a socket or mutating the blockchain.
export function createApiHandler(keeper: Keeper, corsOrigin = "*") {
  return async (req: ApiRequest, res: ApiResponse) => {
    const send = (code: number, body: unknown) => {
      // Read-only and unauthenticated: a web app on another origin may read it.
      res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": corsOrigin });
      res.end(json(body));
    };
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const parts = url.pathname.split("/").filter(Boolean);
      if (req.method !== "GET") return send(405, { error: "GET only" });

      if (url.pathname === "/health") {
        const healthy = !keeper.lastError && !!keeper.lastTick;
        return send(healthy ? 200 : 503, {
          ok: healthy,
          keeper: keeper.chain.keypair.publicKey(),
          rpc: keeper.chain.rpcUrl,
          last_tick: keeper.lastTick,
          last_error: keeper.lastError,
          contracts: keeper.artifacts.current,
        });
      }
      if (url.pathname === "/contracts") {
        return send(200, { current: keeper.artifacts.current, changes_seen: keeper.artifacts.changes });
      }
      if (url.pathname === "/actions") return send(200, keeper.db.recentActions());
      if (parts[0] === "plans" && parts.length === 1) return send(200, keeper.db.allPlans());
      if (parts[0] === "plans" && (parts.length === 2 || (parts.length === 3 && parts[2] === "events"))) {
        const id = Number(parts[1]);
        if (!/^[1-9]\d*$/.test(parts[1]) || !Number.isSafeInteger(id) || id < 1) return send(400, { error: "invalid plan_id" });
        if (parts[2] === "events") return send(200, keeper.db.planEvents(id));
        const c = keeper.artifacts.current;
        const [status, plan, vault, estate, proposal] = await Promise.all([
          keeper.chain.read<PlanStatus>(c.trigger.contractId, "state", [u64(id)]),
          keeper.chain.read<{ owner: string; config: PlanConfig & { beneficiaries_root: bigint } }>(c.registry.contractId, "get_plan", [u64(id)]),
          keeper.chain.read(c.vault.contractId, "plan_state", [u64(id)]),
          keeper.chain.read<[string, Uint8Array] | null>(c.trigger.contractId, "estate_of", [u64(id)]),
          keeper.chain.read<EstateProposal | null>(c.trigger.contractId, "estate_proposal", [u64(id)]),
        ]);
        const d = decide(status, plan.config, Math.floor(Date.now() / 1000));
        // The heirs root is not exposed: it reveals nothing, but it is of no use to whoever queries either.
        const config = { ...plan.config, destination: plan.config.destination[0] === "Heirs" ? ["Heirs"] : plan.config.destination };
        return send(200, {
          plan_id: id, owner: plan.owner, config, status, vault, next: d,
          // `estate` is set only when the Vault can pay it; the proposal may still be contested.
          estate: estate ? { account: estate[0], doc_hash: hex(estate[1]) } : null,
          estate_proposal: proposal ? { ...proposal, doc_hash: hex(proposal.doc_hash) } : null,
        });
      }
      return send(404, { error: "unknown route", routes: ["/health", "/contracts", "/actions", "/plans", "/plans/:id", "/plans/:id/events"] });
    } catch (err) {
      if (err instanceof ContractError && NOT_FOUND_CODES.has(err.code)) return send(404, { error: "plan not found" });
      return send(502, { error: String((err as any)?.message ?? err) });
    }
  };
}

export function startApi(keeper: Keeper, port: number, corsOrigin = "*"): Server {
  const server = createServer(createApiHandler(keeper, corsOrigin));
  server.listen(port);
  return server;
}
