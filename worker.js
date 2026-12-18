/**
 * Cloudflare Worker entrypoint for L.O.C.O. Standalone PWA (Static Assets + /api/proxy).
 * Delegates /api/proxy requests to functions/api/proxy.js and serves static assets from ./dist.
 */

import { onRequestGet, onRequestOptions } from "./functions/api/proxy.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/proxy") {
      if (request.method === "OPTIONS") {
        return onRequestOptions({ request });
      }
      if (request.method === "GET") {
        return onRequestGet({ request, env });
      }
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Allow: "GET, OPTIONS",
        },
      });
    }
    return env.ASSETS.fetch(request);
  },
};
