
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders
      });
    }

    if (url.pathname === "/api/health") {
      return Response.json({
        app: "25AI",
        status: "online",
        backend: "Cloudflare Worker",
        version: "1.0.0"
      }, {
        headers: corsHeaders
      });
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json({
        error: "API belum tersedia"
      }, {
        status: 404,
        headers: corsHeaders
      });
    }

    return env.ASSETS.fetch(request);
  }
};
