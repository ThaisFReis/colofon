// Proxy para o RPC da Soroban que pode ser "derrubado" sob comando, para
// demonstrar as retentativas e a recuperação do keeper.
//   node scripts/flaky-rpc.mjs                 (escuta em 127.0.0.1:8001)
//   curl -X POST 127.0.0.1:8001/__down          RPC "cai" (responde 503)
//   curl -X POST 127.0.0.1:8001/__up            volta ao normal
import { createServer } from "node:http";

const upstream = process.env.UPSTREAM ?? "https://soroban-testnet.stellar.org";
const port = Number(process.env.PORT ?? 8001);
let down = false;

createServer(async (req, res) => {
  if (req.url === "/__down" || req.url === "/__up") {
    down = req.url === "/__down";
    console.log(new Date().toISOString(), down ? "RPC DOWN" : "RPC UP");
    return res.end(down ? "down\n" : "up\n");
  }
  if (down) {
    res.writeHead(503);
    return res.end("RPC indisponível (simulado)");
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    const r = await fetch(upstream, { method: req.method, headers: { "content-type": "application/json" }, body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json" });
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (err) {
    res.writeHead(502);
    res.end(String(err));
  }
}).listen(port, "127.0.0.1", () => console.log(`flaky-rpc em http://127.0.0.1:${port} → ${upstream}`));
