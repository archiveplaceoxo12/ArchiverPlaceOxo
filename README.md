# ArchiverPlaceOxo

ArchiverPlaceOxo is a public, zero-login multi-service web application providing Groq AI chat, browser-side Cloudflare Speed Testing, Free Fire public player lookups via Games Kinbo, FFGlory Guild Glory reseller pricing & enabled regions, and a Facebook contact page.

## Features

- **No Login Required**: Every public tool and service is immediately usable without sign-in, Firebase, or user accounts.
- **Home (`/`) & Services (`/services`)**: Overview cards and factual readiness indicators (`Configured`, `Not configured`, `Unavailable`) without spending API credits.
- **AI Chat (`/chat`)**: Connects exclusively to **Groq** (`GROQ_API_KEY`) with ArchiverPlaceOxo's task-aware automatic selector (`coding`, `reasoning`, `general`) and manual model selection from Groq's live catalogue, SSE streaming, stop/regenerate/retry, sanitized Markdown rendering with code copy, and browser-local history.
- **Speed Test (`/speed-test`)**: Uses `@cloudflare/speedtest` in the browser to measure download/upload bandwidth, unloaded latency, jitter, and loaded latency against Cloudflare's edge. Requires **no** Cloudflare account API key, Zone ID, or Account ID. Packet loss remains `Not configured` unless a real WebRTC TURN server is configured.
- **Free Fire Lookup (`/free-fire`)**: Proxies public UID + region lookups through the server to Games Kinbo (`api.gameskinbo.com`).
- **Free Fire Services (`/free-fire-services`) & Order Tracking (`/track-orders`)**: Unified **FF GLORY** (`https://ff-glory.xyz`) integration using `FF_GLORY_API_KEY` (Bearer auth) for **FREE FIRE INSTANT LIKES** (৳130 BDT) and **FREE FIRE GUILD GLORY BOT** (৳160 BDT) with manual bKash / Nagad / Upay wallet transfer instructions (configured solely via server Secrets), duplicate TrxID protection, immediate login-free Customer ID + one-time Private Access Code tracking, and automatic FF GLORY submission strictly after owner verification.
- **Private Owner Dashboard (`/owner` & `/admin`)**: Server-authenticated (`scrypt` + HttpOnly cookies + CSRF + `noindex, nofollow`) review queue where the owner checks real wallet incoming transactions and clicks **Approve & Process** to trigger FF GLORY fulfilment.
- **Store (`/store`) & Return Page (`/thanks`)**: Displays live FFGlory provider credit prices and currently enabled regions (`GET https://www.ffglory.pro/api/pricing`) plus an external provider panel link (`https://www.ffglory.pro/`).
- **Contact Us (`/contact`)**: Dedicated contact page with the owner's Facebook link (`https://www.facebook.com/SeroCatzAep/`) and copy-link support.
- **Settings (`/settings`), Privacy (`/privacy`), Terms (`/terms`)**: System/Light/Dark themes, local chat history clearing, and server secret configuration status.

---

## Neon Free PostgreSQL (`DATABASE_URL`) & Owner Setup Instructions

1. **Create Free Neon Database**:
   - Visit `https://neon.com/pricing` (`https://neon.com/docs/introduction/plans` — $0/month Free plan has compute-hour, storage, and egress quotas and scales to zero when idle; schedule periodic `pg_dump` backups for production records).
   - Sign up, create a project and database, and copy the **Pooled connection string** (`postgresql://...?sslmode=require`).
   - Add it in **Google AI Studio → Settings → Secrets** as `DATABASE_URL`. Tables (`apo_schema_migrations`, `apo_customers`, `apo_orders`, `apo_order_access_tokens`, `apo_owner_audit`, `apo_owner_settings`) and duplicate-TrxID constraints/indexes are created automatically on first connection.
2. **Configure Private Owner Dashboard Secrets**:
   - Run `npm run hash-owner-password` locally in a secure terminal to generate your salted `scrypt$...` password hash (never store a plaintext password).
   - Add these Secrets in **Google AI Studio → Settings → Secrets**:
     - `OWNER_ADMIN_USERNAME` (e.g. your private owner username)
     - `OWNER_ADMIN_PASSWORD_HASH` (the `scrypt$...` output from `npm run hash-owner-password`)
     - `OWNER_SESSION_SECRET` (32+ random characters)
3. **Configure Receiving Wallet Secrets (`Settings → Secrets`)**:
   - `PAYMENT_BKASH_NUMBER`, `PAYMENT_NAGAD_NUMBER`, `PAYMENT_UPAY_NUMBER` (any missing number automatically marks that wallet method unavailable without falling back to any hardcoded phone number).
4. **Verify Existing Server Secrets (`Settings → Secrets`)**:
   - `GROQ_API_KEY` (`https://console.groq.com/keys`)
   - `GAMESKINBO_API_KEY` (`https://api.gameskinbo.com/`)
   - `FFGLORY_API_KEY` (Legacy FFGlory Store `https://www.ffglory.pro/api-docs`)
   - `FF_GLORY_API_KEY` (Unified FF GLORY Free Fire Services `https://ff-glory.xyz/docs`, Bearer auth)
   - Configured pricing/service flags: `FF_GLORY_LIKES_PRICE_BDT=130`, `FF_GLORY_GUILD_PRICE_BDT=160`, `FF_GLORY_INR_TO_BDT_RATE=1.35`, `FF_GLORY_LIKES_ENABLED=true`, `FF_GLORY_GUILD_ENABLED=true`
   - Configured rate/daily limits (`AI_CHAT_RATE_LIMIT_RPM`, `AI_CONCURRENCY_PER_IP`, `GAMESKINBO_RATE_LIMIT_RPM`, `AI_MAX_COMPLETION_TOKENS`, `AI_DAILY_REQUEST_CAP`, `GAMESKINBO_DAILY_REQUEST_CAP`) remain enforced server-side.
   - Never prefix secret names with `VITE_` and never share secrets in prompts, logs, or commits.
5. **Wallet Commercial-Use Check**:
   - Before opening to public paid traffic, confirm with bKash (`https://www.bkash.com/en/page/personal-retail-account`), Nagad, and Upay that receiving commercial customer transfers on your configured numbers complies with their current terms and limits.
6. **Deploy & Verify**:
   - Build with `npm run build` and start with `npm start`.
