# SolPolice

SolPolice is a wallet trust and scam-prevention layer for Solana. It analyzes a wallet address, generates a trust report, surfaces watchlist and compromise risk signals, stores recent reports, and supports manual review.

## What it does

- Checks SOL balance and transaction history through Solana RPC
- Produces a trust score and shareable wallet report
- Shows watchlist risk and compromise risk signals
- Stores recent trust reports and watchlist activity
- Supports manual review labels such as `Trusted`, `Under Review`, `Suspicious`, and `Blocked`

## Local run

1. Install Node.js 18+.
2. Copy `.env.example` values into your environment or set them manually.
3. Set your Helius RPC URL:

```powershell
$env:HELIUS_RPC_URL="https://mainnet.helius-rpc.com/?api-key=YOUR_API_KEY"
```

4. Start the app:

```powershell
npm start
```

5. Open:

```text
http://localhost:3000
```

## Deployment

This app is ready to deploy as a single Node service.

### Render

1. Push the repo to GitHub.
2. Create a new Web Service in Render.
3. Point it to this repository.
4. Render will detect `render.yaml`, or use:
   - Build command: `npm install`
   - Start command: `npm start`
5. Add the environment variable:
   - `HELIUS_RPC_URL`
6. Deploy and open the generated URL.

### Important note

Do not use GitHub Pages alone for this app. SolPolice needs the Node backend because it proxies RPC calls and stores reports.
