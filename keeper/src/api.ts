// API de status (somente leitura). Os IDs exibidos vêm dos artefatos do Caatinga.
import { createServer, type Server } from "node:http";
import { u64 } from "./chain.ts";
import { decide, type Keeper, type PlanConfig, type PlanStatus } from "./keeper.ts";
import { json } from "./log.ts";

export function startApi(keeper: Keeper, port: number): Server {
  const server = createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(json(body));
    };
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const parts = url.pathname.split("/").filter(Boolean);
      if (req.method !== "GET") return send(405, { error: "somente GET" });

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
      if (parts[0] === "plans" && parts.length >= 2) {
        const id = Number(parts[1]);
        if (!Number.isInteger(id) || id < 1) return send(400, { error: "plan_id inválido" });
        if (parts[2] === "events") return send(200, keeper.db.planEvents(id));
        const c = keeper.artifacts.current;
        const [status, plan, vault] = await Promise.all([
          keeper.chain.read<PlanStatus>(c.trigger.contractId, "state", [u64(id)]),
          keeper.chain.read<{ owner: string; config: PlanConfig & { beneficiaries_root: bigint } }>(c.registry.contractId, "get_plan", [u64(id)]),
          keeper.chain.read(c.vault.contractId, "plan_state", [u64(id)]),
        ]);
        const d = decide(status, plan.config, Math.floor(Date.now() / 1000));
        // A raiz dos herdeiros não é exposta: não revela nada, mas também não serve a quem consulta.
        const { beneficiaries_root: _root, ...config } = plan.config;
        return send(200, { plan_id: id, owner: plan.owner, config, status, vault, next: d });
      }
      return send(404, { error: "rota desconhecida", rotas: ["/health", "/contracts", "/actions", "/plans", "/plans/:id", "/plans/:id/events"] });
    } catch (err) {
      return send(502, { error: String((err as any)?.message ?? err) });
    }
  });
  server.listen(port);
  return server;
}
