// Optional Cloudflare Worker: forwards price requests to E-Control and adds the CORS header.
// Only needed if your browser blocks the direct calls (the "Test connection" button under More tells you).
// Deploy it, then paste its address (for example https://sprit-proxy.yourname.workers.dev) into
// More > Price service address.
export default {
  async fetch(req) {
    const u = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors() });
    if (!u.pathname.startsWith("/search/gas-stations/")) return new Response("Not found", { status: 404, headers: cors() });
    const r = await fetch("https://api.e-control.at/sprit/1.0" + u.pathname + u.search, { headers: { accept: "application/json" } });
    return new Response(r.body, { status: r.status, headers: { ...cors(), "content-type": "application/json", "cache-control": "public, max-age=120" } });
  },
};
const cors = () => ({ "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS", "access-control-allow-headers": "*" });
