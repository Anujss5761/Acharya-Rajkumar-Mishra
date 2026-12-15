// ICE servers for voice/video calls. STUN finds a direct path; TURN relays the call when a direct
// path is blocked (common on mobile data). Configure ONE of these on Render:
//   Cloudflare:  CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN
//   Metered:     METERED_DOMAIN (e.g. yourapp.metered.live) + METERED_API_KEY
//   Any TURN:    TURN_URLS (comma-separated) + TURN_USERNAME + TURN_CREDENTIAL
const STUN = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];

let cache = { at: 0, servers: null };
const TTL_MS = 30 * 60 * 1000;

function provider() {
  if (process.env.CLOUDFLARE_TURN_KEY_ID && process.env.CLOUDFLARE_TURN_API_TOKEN) return "cloudflare";
  if (process.env.METERED_DOMAIN && process.env.METERED_API_KEY) return "metered";
  if (process.env.TURN_URLS && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) return "static";
  return "none";
}

const asArray = (x) => (Array.isArray(x) ? x : x ? [x] : []);

// Browsers block port 53, so drop those URLs.
function clean(servers) {
  return asArray(servers)
    .map((s) => ({ ...s, urls: asArray(s.urls).filter((u) => !/:53(\?|$)/.test(u)) }))
    .filter((s) => s.urls.length);
}

async function fetchTurn(kind) {
  if (kind === "cloudflare") {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${process.env.CLOUDFLARE_TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_TURN_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: 4 * 3600 })
    });
    if (!r.ok) throw new Error(`Cloudflare TURN ${r.status}`);
    return clean((await r.json()).iceServers);
  }
  if (kind === "metered") {
    const domain = process.env.METERED_DOMAIN.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    const r = await fetch(`https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(process.env.METERED_API_KEY)}`);
    if (!r.ok) throw new Error(`Metered TURN ${r.status}`);
    return clean(await r.json());
  }
  if (kind === "static") {
    return [{ urls: process.env.TURN_URLS.split(",").map((s) => s.trim()).filter(Boolean), username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL }];
  }
  return [];
}

async function iceServers() {
  const kind = provider();
  if (kind === "none") return { iceServers: STUN, relay: false };
  if (cache.servers && Date.now() - cache.at < TTL_MS) return { iceServers: [...STUN, ...cache.servers], relay: true };
  try {
    const servers = await fetchTurn(kind);
    cache = { at: Date.now(), servers };
    return { iceServers: [...STUN, ...servers], relay: servers.length > 0 };
  } catch (err) {
    console.error("TURN credentials failed:", err.message);
    return { iceServers: cache.servers ? [...STUN, ...cache.servers] : STUN, relay: Boolean(cache.servers) };
  }
}

function resetCache() {
  cache = { at: 0, servers: null };
}

module.exports = { iceServers, provider, resetCache };
