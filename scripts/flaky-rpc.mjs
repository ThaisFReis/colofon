// Proxy for the Soroban RPC that can be "taken down" on command, to
// demonstrate the keeper's retries and recovery.
//   node scripts/flaky-rpc.mjs                 (listens on 127.0.0.1:8001)
//   curl -X POST 127.0.0.1:8001/__down          RPC "goes down" (responds 503)
//   curl -X POST 127.0.0.1:8001/__up            back to normal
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
    return res.end("RPC unavailable (simulated)");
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
}).listen(port, "127.0.0.1", () => console.log(`flaky-rpc on http://127.0.0.1:${port} → ${upstream}`));
