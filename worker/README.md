# ScannerForge OCR edge (Cloudflare Worker)

A small proxy in front of OCR.space. It exists for one reason: the OCR.space key must never
ship inside the web app. The app posts a page image here, this Worker adds the key and forwards
it, and the text comes back. The image is not stored, not logged and not cached.

## Deploy (free plan, no card)

```bash
cd worker
npx wrangler login          # or: export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...
npx wrangler secret put OCR_SPACE_KEY   # paste the OCR.space key when prompted
npx wrangler deploy
```

`wrangler deploy` prints the Worker URL, e.g. `https://scannerforge-ocr.<account>.workers.dev`.
The app defaults to that URL; it can be changed in Settings without a rebuild.

## Endpoints

- `GET /health` → `{ok:true, engine, maxBytes}` — used by the app's "Test the server" button.
- `POST /ocr` with the image as the raw body and `Content-Type: image/jpeg` →
  `{text, words:[{t,x,y,w,h}], w, h, via, ms}`. Errors return a JSON `error` and a status the app
  treats as "fall back to on-device": `429` for quota/rate, `502`/`503` for upstream trouble.

## Limits

- Body cap: 1.5 MB (OCR.space's free tier caps a page at 1 MB, so the app compresses before sending).
- Per-IP burst guard: 40 requests a minute, best effort per isolate.
- Origins allowed are listed in `wrangler.toml` (`ALLOWED_ORIGINS`).
- Cloudflare Workers free plan: 100,000 requests a day. OCR.space free tier: 25,000 conversions a
  month on engines 1-2 and 500 requests a day per IP.
