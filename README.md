# ArchiverPlaceOxo

ArchiverPlaceOxo is a public, zero-login multi-service web application providing Groq AI chat, browser-side Cloudflare Speed Testing, Free Fire public player lookups via Games Kinbo, FFGlory Guild Glory reseller pricing & enabled regions, and a Facebook contact page.

## Features

- **No Login Required**: Every public tool and service is immediately usable without sign-in, Firebase, or user accounts.
- **Home (`/`) & Services (`/services`)**: Overview cards and factual readiness indicators (`Configured`, `Not configured`, `Unavailable`) without spending API credits.
- **AI Chat (`/chat`)**: Connects exclusively to **Groq** (`GROQ_API_KEY`) with ArchiverPlaceOxo's task-aware automatic selector (`coding`, `reasoning`, `general`) and manual model selection from Groq's live catalogue, SSE streaming, stop/regenerate/retry, sanitized Markdown rendering with code copy, and browser-local history.
- **Speed Test (`/speed-test`)**: Uses `@cloudflare/speedtest` in the browser to measure download/upload bandwidth, unloaded latency, jitter, and loaded latency against Cloudflare's edge. Requires **no** Cloudflare account API key, Zone ID, or Account ID. Packet loss remains `Not configured` unless a real WebRTC TURN server is configured.
- **Free Fire Lookup (`/free-fire`)**: Proxies public UID + region lookups through the server to Games Kinbo (`api.gameskinbo.com`).
- **Store (`/store`) & Return Page (`/thanks`)**: Displays live FFGlory provider credit prices and currently enabled regions (`GET https://ffglory.pro/api/pricing`) plus an external provider panel link (`https://ffglory.pro/`). Does not collect payments or trigger credit-spending FFGlory endpoints (`auto-clan-group`, `create-coupon`) because FFGlory's published reseller API does not document a customer checkout or signed callback. `/thanks` always displays payment/fulfilment as unverified.
- **Contact Us (`/contact`)**: Dedicated contact page with the owner's Facebook link (`https://www.facebook.com/SeroCatzAep/`) and copy-link support.
- **Settings (`/settings`), Privacy (`/privacy`), Terms (`/terms`)**: System/Light/Dark themes, local chat history clearing, and server secret configuration status.

---

## Owner Setup Instructions (Beginner Guide)

1. **Open Google AI Studio**: Go to `https://aistudio.google.com/` and open this project in Build mode.
2. **Verify Dependencies**: Ensure dependencies are installed (`npm install`).
3. **Server-Side Secrets (`Settings → Secrets`)**:
   - `GROQ_API_KEY` (Groq AI Chat via `https://console.groq.com/keys`)
   - `GAMESKINBO_API_KEY` (Free Fire Lookup via `https://api.gameskinbo.com/`)
   - `FFGLORY_API_KEY` (FFGlory reseller API via `https://www.ffglory.pro/api-docs` — use the **Refresh API Key** action first to replace any exposed personal key)
   - Optional: `PUBLIC_SITE_URL` (your deployed `https://...` origin for same-origin API checks)
   - Configured abuse & spend ceilings (already supported by server):
     - `AI_CHAT_RATE_LIMIT_RPM`, `AI_CONCURRENCY_PER_IP`, `GAMESKINBO_RATE_LIMIT_RPM`
     - `AI_MAX_COMPLETION_TOKENS`, `AI_DAILY_REQUEST_CAP`, `GAMESKINBO_DAILY_REQUEST_CAP`
   - Never prefix secret names with `VITE_` and never put keys in browser storage, chat messages, or client code.
4. **Cloudflare Speed Test Needs No Account Key**:
   - The visitor **Speed Test** (`/speed-test`) works directly in the browser via `@cloudflare/speedtest` and does **not** use a Cloudflare Global API Key, API Token, Zone ID, or Account ID.
5. **Configure Provider Spend Limits**:
   - Keep hard monthly/credit spend limits inside your Groq, Games Kinbo, and FFGlory dashboards alongside server-side rate and daily request caps.
   - Note: server-side rate/daily counters use in-memory tracking per running server process and reset when the instance restarts or scales horizontally.
6. **FFGlory Payment/Callback Limitation**:
   - FFGlory's current reseller API deducts owner credits on `POST /api/client/auto-clan-group` and does not document a per-customer hosted checkout URL or signed payment webhook. Keep credit-consuming endpoints disabled until FFGlory documents a verified customer checkout + signed callback.
7. **Run Preview & Test Every Route**:
   - Visit `/`, `/services`, `/chat`, `/speed-test`, `/free-fire`, `/store`, `/contact`, `/settings`, `/privacy`, `/terms`, and `/thanks`.
   - Test both desktop sidebar and 320px mobile hamburger drawer.
8. **Deploy Only After Testing**:
   - Build with `npm run build` and run with `npm start`.
   - Never share API keys in prompts, screenshots, or Git commits.
