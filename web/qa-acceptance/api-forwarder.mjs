// The Android app talks to the API natively (CapacitorHttp), so CORS does not
// apply to it. This forwards the app's bundle, opened in a browser, to the
// tested API the same way: no Origin header, every method, streamed bodies.
import http from "node:http";
const target = process.env.QA_API || "http://localhost:5000/api";
http.createServer(async (req, res) => {
  const cors = { "access-control-allow-origin": req.headers.origin || "*", "access-control-allow-headers": req.headers["access-control-request-headers"] || "*", "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE", "access-control-allow-credentials": "true", "access-control-expose-headers": "*" };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  try {
    const drop = new Set(["host", "origin", "referer", "connection", "content-length", "transfer-encoding", "accept-encoding"]);
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !drop.has(k) && !k.startsWith("sec-")));
    const body = ["GET", "HEAD"].includes(req.method) ? undefined : await new Response(req).arrayBuffer();
    const answer = await fetch(target + req.url.replace(/^\/api/, ""), { method: req.method, headers, body });
    res.writeHead(answer.status, { ...cors, "content-type": answer.headers.get("content-type") || "application/octet-stream" });
    res.end(Buffer.from(await answer.arrayBuffer()));
  } catch (error) {
    res.writeHead(502, cors);
    res.end(JSON.stringify({ success: false, message: String(error?.cause?.code || error) }));
  }
}).listen(8092, () => console.log("forwarding to", target));
