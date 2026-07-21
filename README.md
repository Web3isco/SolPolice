# SolPolice

SolPolice is a wallet trust and scam-prevention app for Solana. It analyzes a wallet address, generates a trust report, and surfaces watchlist and compromise risk signals from public on-chain activity.

## What it does

- Checks SOL balance and recent transaction history through Solana RPC (via Helius)
- Produces a trust score and shareable wallet report
- Shows watchlist risk and compromise risk signals
- Stores report history and flagged wallets
- Manual review system for wallet operators
- SOL Rent Recovery tool (coming soon)

## Architecture

- **Backend:** Node.js server (`server.js`) proxies all Solana RPC calls through Helius, keeping API keys secure
- **Frontend:** `index.html` + `script.js` + `style.css` — calls the server API, no direct RPC exposure
- **Data:** JSON file store at `data/solpolice-store.json`

## Local development

```bash
# Install dependencies (none yet, but ready for future)
npm install

# Copy and configure environment variables
cp .env.example .env
# Edit .env with your Helius API key

# Start the server
npm start
# Opens at http://localhost:3000
```

## Deployment

### Render (recommended)

1. Push to GitHub
2. Connect repo to Render
3. Set environment variable `HELIUS_RPC_URL` with your Helius API key
4. Optionally set `ALLOWED_ORIGIN` to your production URL
5. Deploy — health check at `/health`

### GitHub Pages (static frontend only)

1. Push to `main` branch
2. In GitHub, open Settings > Pages
3. Set source to GitHub Actions
4. Wait for the workflow to finish

Note: GitHub Pages serves only the static frontend. You need a running backend server for wallet analysis to work.

## Important note

The server proxies all Solana RPC calls through Helius. Never expose your RPC API key in the frontend or commit it to the repository.
