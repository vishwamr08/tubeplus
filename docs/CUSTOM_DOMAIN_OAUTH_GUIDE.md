# TubePlus Custom Domain & Google OAuth Verification Guide

Google does **not** allow developers to verify ownership of shared hosting subdomains such as `*.onrender.com` in Google Search Console for production OAuth verification. This guide keeps the current Render deployment working as-is while preparing TubePlus for your own custom domain (for example, `tubeplus.example` — replace with the domain you purchase).

> **Important:** Do **not** change existing Google OAuth credentials, Authorized Redirect URIs, or production Render environment variables until your custom domain DNS and TLS certificates are live and verified.

---

## 1. Current Production URLs (Unchanged)

| Component | Current URL |
| --- | --- |
| Frontend (Render Static Site) | `https://tubeplus-frontend.onrender.com` |
| Backend (Render Docker Service) | `https://tubeplus-backend.onrender.com` |
| Privacy Policy | `https://tubeplus-frontend.onrender.com/privacy` |
| Terms of Service | `https://tubeplus-frontend.onrender.com/terms` |
| Google Sign-In Callback | `https://tubeplus-backend.onrender.com/api/auth/google/callback` |
| YouTube Connect Callback | `https://tubeplus-backend.onrender.com/api/youtube/connect/callback` |

---

## 2. DNS Configuration (After Purchasing a Custom Domain)

Assume your registered domain is `example.com`:

| Hostname | Type | Value / Target | Purpose |
| --- | --- | --- | --- |
| `@` (apex/root) | `ALIAS` / `ANAME` / `A` | Value shown by Render after adding `example.com` (Render's static site custom-domain apex IP `216.24.57.1` if your DNS lacks ALIAS/ANAME) | Primary web app homepage |
| `www` | `CNAME` | `tubeplus-frontend.onrender.com` | Optional `www` redirect to apex |
| `api` | `CNAME` | `tubeplus-backend.onrender.com` | Optional custom API subdomain |
| `@` | `TXT` | `google-site-verification=<token-from-GSC>` | Google Search Console domain ownership verification |

> **Note:** Always copy the exact DNS target values displayed inside **Render Dashboard → Service → Settings → Custom Domains**, because Render issues the TLS certificate only after DNS propagates to the configured target.

If you host behind **Cloudflare DNS**, set the DNS record to **DNS only** (grey cloud) while Render provisions the TLS certificate and Google verifies the `TXT` record.

---

## 3. Attach Custom Domains on Render

1. **Frontend (`tubeplus-frontend`):**
   - Render Dashboard → `tubeplus-frontend` → **Settings → Custom Domains** → Add `example.com` (and optionally `www.example.com`).
   - Wait for TLS status to show **Issued / Verified**.
   - Note that `render.yaml` already rewrites `/*` → `/index.html`, so `/`, `/privacy`, and `/terms` serve publicly with HTTP 200.
2. **Backend (`tubeplus-backend`, optional but recommended for first-party cookies):**
   - Render Dashboard → `tubeplus-backend` → **Settings → Custom Domains** → Add `api.example.com`.
   - Wait for TLS status to show **Issued / Verified**.

---

## 4. Environment Variable Updates (After Custom Domain Is Live)

The frontend reads `VITE_PUBLIC_APP_URL` via [`frontend/src/config/site.ts`](../frontend/src/config/site.ts). If unset, it automatically uses `window.location.origin` (or `https://tubeplus-frontend.onrender.com` during SSR/tests).

Update these variables **only after** DNS + HTTPS work on the new domain:

### Frontend (`tubeplus-frontend`)
- `VITE_PUBLIC_APP_URL=https://example.com`
- `VITE_API_BASE_URL=https://api.example.com` (only if attaching `api.example.com`)
- `VITE_WS_BASE_URL=wss://api.example.com` (only if attaching `api.example.com`)

Trigger a frontend redeploy so Vite bakes the updated `VITE_*` variables into `dist/`.

### Backend (`tubeplus-backend`)
- `FRONTEND_URL=https://example.com`
- `FRONTEND_ORIGINS=https://example.com,https://www.example.com,https://tubeplus-frontend.onrender.com` (keep Render origin during transition)
- `APP_BASE_URL=https://api.example.com` (only if attaching `api.example.com`)
- `GOOGLE_REDIRECT_URI=https://api.example.com/api/auth/google/callback` (only after adding this URI in Google Cloud Console first!)
- `YOUTUBE_REDIRECT_URI=https://api.example.com/api/youtube/connect/callback` (only after adding this URI in Google Cloud Console first!)

---

## 5. Google Cloud Console & Search Console Verification Checklist

1. **Verify domain ownership:**
   - Open [Google Search Console](https://search.google.com/search-console) → **Add property → Domain** → enter `example.com`.
   - Add the provided `TXT` record to your DNS and verify.
2. **OAuth Consent Screen → Branding:**
   - **App name:** `TubePlus`
   - **User support email:** `vishwamr948@gmail.com`
   - **App logo (120×120 PNG, square, <= 1 MB):** Upload [`frontend/public/icons/tubeplus-oauth-logo-120.png`](../frontend/public/icons/tubeplus-oauth-logo-120.png) (matches the header, sidebar, homepage, auth modal, favicon, and PWA icons).
   - **Application home page:** `https://example.com`
   - **Application privacy policy link:** `https://example.com/privacy`
   - **Application terms of service link:** `https://example.com/terms`
   - **Authorized domains:** Add `example.com` (remove `onrender.com` from Authorized domains only if no redirect URI or link still uses it).
3. **Credentials → OAuth 2.0 Client ID (Web application):**
   - **Authorized JavaScript origins:** Add `https://example.com` (keep `https://tubeplus-frontend.onrender.com` during transition).
   - **Authorized redirect URIs:** Add `https://api.example.com/api/auth/google/callback` and `https://api.example.com/api/youtube/connect/callback` **before** switching backend env vars.
4. **Verify live pages before clicking Submit for Verification:**
   - `https://example.com/` loads publicly signed-out with TubePlus branding, product overview, Google data disclosures, non-consensual intimate imagery clarification, and links to `/privacy` and `/terms`.
   - `https://example.com/privacy` returns HTTP 200 without login.
   - `https://example.com/terms` returns HTTP 200 without login.
   - All links work on desktop and mobile viewports.
