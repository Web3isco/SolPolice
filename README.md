# SolPolice

SolPolice is a wallet trust and scam-prevention app for Solana. It analyzes a wallet address, generates a trust report, and surfaces watchlist and compromise risk signals from public on-chain activity.

## What it does

- Checks SOL balance and recent transaction history through Solana RPC
- Produces a trust score and shareable wallet report
- Shows watchlist risk and compromise risk signals
- Works as a static frontend for hackathon demos and GitHub Pages deployment

## Live links

- Repository: `https://github.com/Web3isco/SolPolice`
- GitHub Pages URL after Pages is enabled: `https://web3isco.github.io/SolPolice/`

## Local run

Open `index.html` in a browser, or serve the folder with a simple static server if you prefer.

## Deployment

This repo now includes a GitHub Pages workflow for the static frontend build.

### GitHub Pages

1. Push the repo to GitHub.
2. In GitHub, open `Settings > Pages`.
3. Set the source to `GitHub Actions`.
4. Wait for the `Deploy static site to GitHub Pages` workflow to finish.
5. Open:

```text
https://web3isco.github.io/SolPolice/
```

## Important note

The current hackathon build calls Alchemy directly from the browser. Rotate the RPC key after the hackathon if you do not want it exposed long-term.
