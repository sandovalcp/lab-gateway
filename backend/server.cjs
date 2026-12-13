// Backend de laboratório: Node puro, sem dependências.
const http = require("http");
const os = require("os");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 8080);
const VERSION = process.env.APP_VERSION || "v1";
const API_KEY = process.env.API_KEY || "lab-secret";
let ready = true;
let users = [
  { id: 1, name: "Ada Lovelace" },
  { id: 2, name: "Linus Torvalds" },
];
let nextId = 3;

const info = () => ({
  version: VERSION,
  pod: process.env.POD_NAME || os.hostname(),
  node: process.env.NODE_NAME || "unknown",
  namespace: process.env.POD_NAMESPACE || "unknown",
  podIP: process.env.POD_IP || "unknown",
  time: new Date().toISOString(),
});

function send(res, status, body, headers = {}) {
  const data = typeof body === "string" ? body : JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "content-type": typeof body === "string" ? "text/plain" : "application/json",
    "x-backend-version": VERSION,
    "x-backend-pod": info().pod,
    ...headers,
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => resolve(b));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname.replace(/^\/api/, "") || "/";
  const q = url.searchParams;
  const started = Date.now();
  res.on("finish", () =>
    console.log(JSON.stringify({ m: req.method, p: url.pathname, s: res.statusCode, ms: Date.now() - started })),
  );

  if (req.method === "OPTIONS") return send(res, 204, "");

  // Saúde
  if (p === "/healthz" || p === "/health") return send(res, 200, { status: "ok", ...info() });
  if (p === "/readyz") return ready ? send(res, 200, { ready }) : send(res, 503, { ready });
  if (p === "/admin/ready" && req.method === "POST") {
    ready = q.get("value") !== "false";
    return send(res, 200, { ready });
  }

  if (p === "/" || p === "/info") return send(res, 200, info());

  if (p.startsWith("/echo")) {
    const body = await readBody(req);
    return send(res, 200, { method: req.method, path: url.pathname, query: Object.fromEntries(q), headers: req.headers, body, ...info() });
  }
  if (p === "/headers") return send(res, 200, req.headers);
  if (p === "/ip") return send(res, 200, { remote: req.socket.remoteAddress, xff: req.headers["x-forwarded-for"] || null });

  let m;
  if ((m = p.match(/^\/status\/(\d{3})$/))) return send(res, Number(m[1]), { status: Number(m[1]), ...info() });
  if ((m = p.match(/^\/delay\/(\d+)$/))) {
    const ms = Math.min(Number(m[1]), 60000);
    return setTimeout(() => send(res, 200, { delayedMs: ms, ...info() }), ms);
  }
  if (p === "/flaky") {
    const rate = Number(q.get("rate") || 0.5);
    return Math.random() < rate ? send(res, 503, { error: "falha simulada", ...info() }) : send(res, 200, { ok: true, ...info() });
  }
  if (p === "/cpu") {
    const ms = Math.min(Number(q.get("ms") || 200), 10000);
    const end = Date.now() + ms;
    while (Date.now() < end) Math.sqrt(Math.random());
    return send(res, 200, { burnedMs: ms, ...info() });
  }
  if (p === "/large") {
    const kb = Math.min(Number(q.get("kb") || 100), 50 * 1024);
    return send(res, 200, "x".repeat(kb * 1024));
  }
  if (p === "/stream") {
    const n = Math.min(Number(q.get("n") || 10), 100);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "x-backend-version": VERSION });
    let i = 0;
    const t = setInterval(() => {
      res.write(`data: ${JSON.stringify({ i, ...info() })}\n\n`);
      if (++i >= n) { clearInterval(t); res.end(); }
    }, 1000);
    req.on("close", () => clearInterval(t));
    return;
  }
  if (p === "/secure") {
    const ok = req.headers["x-api-key"] === API_KEY || req.headers.authorization === `Bearer ${API_KEY}`;
    return ok ? send(res, 200, { secret: "acesso liberado", ...info() }) : send(res, 401, { error: "unauthorized" });
  }
  if (p === "/redirect") return send(res, 302, "", { location: q.get("to") || "/api/info" });

  // CRUD em memória
  if (p === "/users") {
    if (req.method === "GET") return send(res, 200, users);
    if (req.method === "POST") {
      try {
        const { name } = JSON.parse((await readBody(req)) || "{}");
        if (!name) return send(res, 400, { error: "name obrigatório" });
        const u = { id: nextId++, name };
        users.push(u);
        return send(res, 201, u);
      } catch { return send(res, 400, { error: "JSON inválido" }); }
    }
  }
  if ((m = p.match(/^\/users\/(\d+)$/))) {
    const id = Number(m[1]);
    const u = users.find((x) => x.id === id);
    if (!u) return send(res, 404, { error: "not found" });
    if (req.method === "GET") return send(res, 200, u);
    if (req.method === "PUT" || req.method === "PATCH") {
      try { Object.assign(u, JSON.parse(await readBody(req)), { id }); return send(res, 200, u); }
      catch { return send(res, 400, { error: "JSON inválido" }); }
    }
    if (req.method === "DELETE") { users = users.filter((x) => x.id !== id); return send(res, 204, ""); }
  }

  send(res, 404, { error: "rota não encontrada", path: url.pathname });
});

server.listen(PORT, () => console.log(`lab-backend ${VERSION} on :${PORT}`));
process.on("SIGTERM", () => { ready = false; setTimeout(() => server.close(() => process.exit(0)), 3000); });
