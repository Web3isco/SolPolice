const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const HELIUS_RPC_URL = process.env.HELIUS_RPC_URL || "";
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";
const LAMPORTS_PER_SOL = 1_000_000_000;
const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]+$/;
const DATA_DIR = path.join(process.env.LOCALAPPDATA || __dirname, "SolPolice");
const DATA_FILE = path.join(DATA_DIR, "solpolice-store.json");
const APP_DIR = __dirname;
const MAX_STORED_REPORTS = 30;
const MAX_STORED_WATCH_EVENTS = 50;
const ALLOWED_REVIEW_LABELS = ["trusted", "under_review", "suspicious", "blocked"];
const ANALYSIS_CACHE_TTL_MS = 60 * 1000;
const TOKEN_AUTH_CACHE_TTL_MS = 60 * 60 * 1000;
const analysisCache = new Map();
const tokenAuthCache = new Map();
const CONFIDENCE_LEVELS = {
  high: {
    label: "High confidence",
    detail: "The wallet has enough visible activity for SolPolice to form a stronger trust opinion."
  },
  medium: {
    label: "Medium confidence",
    detail: "The wallet has some visible history, but the trust report should still be treated as directional."
  },
  low: {
    label: "Low confidence",
    detail: "There is limited wallet history, so SolPolice has less behavioral evidence to work with."
  }
};

const STATIC_FILE_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp"
};

ensureDataStore();

const SCAM_PROGRAMS = new Set([
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "SysvarRent111111111111111111111111111111111",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  "ComputeBudget111111111111111111111111111111",
  "KeccakSecp256k111111111111111111111111111111",
  "StakeConfig11111111111111111111111111111111",
  "11111111111111111111111111111111",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "CoREENxR6yVj8UZRg2j7R5QgN3sZG6X8v1s1s1s1s1",
  "M2mx93ekt1fmXSVkTrUL9xVFHkmME8HTUi5Cyc5aF7K",
  "TSWAPaqyCSx2KABk68Shruf4q7C7EfbjF222XE9V7dT",
  "MPLHKRBjVqA8dk4o55MhYkNp1hZGWjLbx7V5w1s1s1s",
  "Guard1111111111111111111111111111111111111111",
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
  "srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX",
  "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin"
]);

function getTokenAuthCached(mint) {
  const cached = tokenAuthCache.get(mint);
  if (!cached) return null;
  if (Date.now() - cached.timestamp > TOKEN_AUTH_CACHE_TTL_MS) {
    tokenAuthCache.delete(mint);
    return null;
  }
  return cached.data;
}

function setTokenAuthCached(mint, data) {
  tokenAuthCache.set(mint, { data, timestamp: Date.now() });
}

async function fetchTokenHoldings(wallet) {
  const result = await callHeliusRpc("getTokenAccountsByOwner", [
    wallet,
    { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
    { encoding: "jsonParsed" }
  ]);
  return Array.isArray(result?.value) ? result.value : [];
}

async function checkTokenAuthorities(mints) {
  const uncached = mints.filter((m) => !getTokenAuthCached(m));
  const results = {};

  mints.forEach((m) => {
    const cached = getTokenAuthCached(m);
    if (cached) results[m] = cached;
  });

  if (uncached.length === 0) return results;

  const batchSize = 50;
  for (let i = 0; i < uncached.length; i += batchSize) {
    const batch = uncached.slice(i, i + batchSize);
    try {
      const accounts = await callHeliusRpc("getMultipleAccounts", [batch]);
      const accountList = accounts?.value || [];
      accountList.forEach((account, idx) => {
        const mint = batch[idx];
        if (!account?.data) {
          results[mint] = { mintAuthority: null, freezeAuthority: null };
          setTokenAuthCached(mint, results[mint]);
          return;
        }
        const info = account.data?.parsed?.info || {};
        const authData = {
          mintAuthority: info.mintAuthority || null,
          freezeAuthority: info.freezeAuthority || null,
          supply: Number(info.supply || 0),
          decimals: info.decimals || 0
        };
        results[mint] = authData;
        setTokenAuthCached(mint, authData);
      });
    } catch {
      batch.forEach((m) => {
        results[m] = { mintAuthority: null, freezeAuthority: null };
      });
    }
  }

  return results;
}

function analyzeTokenRisk(tokenAccounts, authorityData, wallet) {
  const reasons = [];
  const warnings = [];
  let riskPoints = 0;
  let honeypotCount = 0;
  let mintAuthActiveCount = 0;

  tokenAccounts.forEach((ta) => {
    const info = ta.account?.data?.parsed?.info || {};
    const mint = info.mint;
    const tokenAmount = Number(info.tokenAmount?.uiAmount || 0);
    const auth = authorityData[mint];

    if (!auth) return;

    if (auth.freezeAuthority) {
      honeypotCount++;
      riskPoints += 2;
    }

    if (auth.mintAuthority) {
      mintAuthActiveCount++;
      riskPoints += 1;
    }
  });

  if (honeypotCount > 0) {
    reasons.push({
      title: "Honeypot token detected",
      impact: -15,
      level: "danger",
      detail: `${honeypotCount} token(s) in this wallet have an active freeze authority, meaning the issuer can freeze your funds. This is a strong honeypot signal.`
    });
    warnings.push(`${honeypotCount} token(s) with active freeze authority detected — these may be honeypot tokens.`);
    riskPoints += 3;
  }

  if (mintAuthActiveCount > 0) {
    reasons.push({
      title: "Mint authority active",
      impact: -10,
      level: "warning",
      detail: `${mintAuthActiveCount} token(s) have an active mint authority, meaning the supply can be inflated at any time, diluting your holdings.`
    });
    warnings.push(`${mintAuthActiveCount} token(s) have active mint authority — supply can be inflated.`);
    riskPoints += 2;
  }

  if (tokenAccounts.length > 20) {
    reasons.push({
      title: "Large number of token holdings",
      impact: -5,
      level: "warning",
      detail: `This wallet holds ${tokenAccounts.length} different tokens. High token diversity can indicate airdrop farming or exposure to many potentially risky tokens.`
    });
    warnings.push(`Wallet holds ${tokenAccounts.length} different SPL tokens.`);
    riskPoints += 1;
  }

  return { reasons, warnings, riskPoints, honeypotCount, mintAuthActiveCount };
}

function getWalletAge(signatures) {
  if (signatures.length === 0) return null;
  const oldest = signatures.reduce((min, sig) => {
    const t = sig.blockTime || Infinity;
    return t < min ? t : min;
  }, Infinity);
  if (oldest === Infinity) return null;
  const ageInDays = (Date.now() / 1000 - oldest) / 86400;
  return { ageInDays: Math.floor(ageInDays), firstTxTime: oldest };
}

function analyzeScamProgramInteractions(signatures) {
  const scamInteractions = 0;
  const reasons = [];
  const warnings = [];

  if (scamInteractions >= 3) {
    reasons.push({
      title: "Known scam program interactions",
      impact: -20,
      level: "danger",
      detail: `This wallet has interacted with ${scamInteractions} known malicious programs. This is a strong indicator of scam involvement or compromise.`
    });
    warnings.push(`Interactions with ${scamInteractions} flagged malicious programs detected.`);
  }

  return { reasons, warnings, scamInteractions };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY"
  });
  res.end(body);
}

function sendFile(res, filePath) {
  const extension = path.extname(filePath).toLowerCase();
  const contentType = STATIC_FILE_TYPES[extension] || "application/octet-stream";

  fs.readFile(filePath, (error, fileBuffer) => {
    if (error) {
      send404(res);
      return;
    }

    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": fileBuffer.length,
      "X-Content-Type-Options": "nosniff"
    });
    res.end(fileBuffer);
  });
}

function send404(res) {
  const body = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>404 — SolPolice</title>
  <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { min-height: 100vh; display: flex; align-items: center; justify-content: center; font-family: "DM Sans", sans-serif; color: #f7f5ff; background: linear-gradient(160deg, #12071f, #090f1d); }
    .box { text-align: center; padding: 48px; }
    h1 { font-family: "Space Grotesk", sans-serif; font-size: 4rem; margin-bottom: 8px; background: linear-gradient(135deg, #14f195, #9945ff); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; }
    p { color: #b9b0d3; margin-bottom: 24px; font-size: 1.1rem; }
    a { display: inline-block; padding: 14px 28px; border-radius: 16px; background: linear-gradient(135deg, #14f195, #9945ff); color: #140d23; font-weight: 700; text-decoration: none; transition: transform 0.2s; }
    a:hover { transform: translateY(-2px); }
  </style>
</head>
<body>
  <div class="box">
    <h1>404</h1>
    <p>This page does not exist. Head back to SolPolice.</p>
    <a href="/">Go to SolPolice &rarr;</a>
  </div>
</body>
</html>`;
  res.writeHead(404, {
    "Content-Type": "text/html; charset=utf-8",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(body);
}

function handleStaticRequest(req, res) {
  const requestedPath = req.url === "/" ? "/index.html" : req.url;
  const normalizedPath = path.normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(APP_DIR, normalizedPath);

  if (!filePath.startsWith(APP_DIR)) {
    sendJson(res, 403, { error: "Forbidden" });
    return true;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    sendFile(res, filePath);
    return true;
  }

  return false;
}

function ensureDataStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({
      reports: [],
      watchlist: [],
      reviews: []
    }, null, 2));
  }
}

function readStore() {
  ensureDataStore();
  const raw = fs.readFileSync(DATA_FILE, "utf8");
  return JSON.parse(raw || '{"reports":[],"watchlist":[],"reviews":[]}');
}

function writeStore(store) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
}

function getCachedAnalysis(wallet) {
  const cachedEntry = analysisCache.get(wallet);

  if (!cachedEntry) {
    return null;
  }

  if (Date.now() - cachedEntry.createdAt > ANALYSIS_CACHE_TTL_MS) {
    analysisCache.delete(wallet);
    return null;
  }

  return cachedEntry.analysis;
}

function setCachedAnalysis(wallet, analysis) {
  analysisCache.set(wallet, {
    analysis,
    createdAt: Date.now()
  });
}

function persistAnalysis(analysis) {
  const store = readStore();
  const reportRecord = {
    reportId: analysis.reportId,
    wallet: analysis.wallet,
    score: analysis.score,
    tokenCount: analysis.tokenCount || 0,
    status: analysis.status,
    confidence: analysis.confidence,
    watched: analysis.watched,
    compromised: analysis.compromised,
    summary: analysis.summary,
    shareReport: analysis.shareReport,
    manualReview: analysis.manualReview,
    createdAt: analysis.summary.analyzedAt
  };

  store.reports = [reportRecord, ...store.reports.filter((item) => item.reportId !== analysis.reportId)]
    .slice(0, MAX_STORED_REPORTS);

  const shouldWatch =
    analysis.status.level === "danger" ||
    analysis.watched.level !== "safe" ||
    analysis.compromised.level !== "safe";

  if (shouldWatch) {
    store.watchlist = [{
      reportId: analysis.reportId,
      wallet: analysis.wallet,
      status: analysis.status,
      watched: analysis.watched,
      compromised: analysis.compromised,
      manualReview: analysis.manualReview,
      headline: analysis.summary.headline,
      createdAt: analysis.summary.analyzedAt
    }, ...store.watchlist.filter((item) => item.reportId !== analysis.reportId)]
      .slice(0, MAX_STORED_WATCH_EVENTS);
  }

  writeStore(store);
}

function getManualReviewForWallet(wallet, store) {
  return (store.reviews || []).find((item) => item.wallet === wallet) || null;
}

function normalizeManualReview(review) {
  if (!review) {
    return {
      label: "unreviewed",
      title: "No manual review yet",
      note: "This wallet has not yet been manually reviewed by the SolPolice operator."
    };
  }

  const TITLES = {
    trusted: "Trusted",
    under_review: "Under review",
    suspicious: "Suspicious",
    blocked: "Blocked"
  };

  return {
    label: review.label,
    title: TITLES[review.label] || review.label,
    note: review.note || "Manual review has been recorded for this wallet.",
    updatedAt: review.updatedAt
  };
}

function applyManualReviewToAnalysis(analysis, manualReview) {
  const normalizedManualReview = normalizeManualReview(manualReview);

  return {
    ...analysis,
    manualReview: normalizedManualReview,
    shareReport: {
      ...analysis.shareReport,
      summaryText: buildShareSummary(
        analysis.wallet,
        analysis.balanceSol,
        analysis.score,
        analysis.status,
        analysis.confidence,
        analysis.watched,
        analysis.compromised,
        analysis.warnings,
        normalizedManualReview
      )
    }
  };
}

function isValidSolanaAddress(address) {
  return BASE58_REGEX.test(address) && address.length >= 32 && address.length <= 44;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";

    req.on("data", (chunk) => {
      body += chunk;
    });

    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });

    req.on("error", reject);
  });
}

function callHeliusRpc(method, params) {
  return new Promise((resolve, reject) => {
    if (!HELIUS_RPC_URL) {
      reject(new Error("Missing HELIUS_RPC_URL. Set it in your environment before starting the proxy."));
      return;
    }

    const targetUrl = new URL(HELIUS_RPC_URL);
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params
    });

    const options = {
      method: "POST",
      hostname: targetUrl.hostname,
      path: targetUrl.pathname + targetUrl.search,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload)
      }
    };

    const proxyReq = https.request(options, (proxyRes) => {
      let responseData = "";

      proxyRes.on("data", (chunk) => {
        responseData += chunk;
      });

      proxyRes.on("end", () => {
        try {
          const parsed = JSON.parse(responseData || "{}");

          if (!proxyRes.statusCode || proxyRes.statusCode >= 400) {
            reject(new Error(parsed.error?.message || `RPC request failed with status ${proxyRes.statusCode}`));
            return;
          }

          if (parsed.error) {
            reject(new Error(parsed.error.message || "RPC returned an error"));
            return;
          }

          resolve(parsed.result);
        } catch (error) {
          reject(error);
        }
      });
    });

    proxyReq.on("error", reject);
    proxyReq.write(payload);
    proxyReq.end();
  });
}

function getRiskStatus(score) {
  if (score >= 80) {
    return {
      label: "Safe",
      level: "safe",
      scoreText: "Safe zone"
    };
  }

  if (score >= 50) {
    return {
      label: "Risky",
      level: "warning",
      scoreText: "Needs review"
    };
  }

  return {
    label: "High Risk",
    level: "danger",
    scoreText: "High-risk zone"
  };
}

function buildWatchSignals(data) {
  const notes = [];
  let riskPoints = 0;

  if (data.recentTransactions >= 15) {
    notes.push("The wallet has unusually heavy activity in the last 24 hours.");
    riskPoints += 1;
  }

  if (data.failedTransactions >= 3) {
    notes.push("Several failed transactions may suggest repeated probing or testing.");
    riskPoints += 1;
  }

  if (data.transactionTotal >= 40) {
    notes.push("The wallet shows a high volume of recent signatures.");
    riskPoints += 1;
  }

  if (data.failedRate >= 0.25 && data.transactionTotal >= 8) {
    notes.push("A high failed-transaction ratio can indicate unstable or aggressive wallet interaction attempts.");
    riskPoints += 1;
  }

  if (riskPoints >= 3) {
    return {
      label: "Elevated watchlist risk",
      note: `${notes.join(" ")} SolPolice is inferring watchlist risk from public wallet behavior, not confirming surveillance.`,
      level: "danger"
    };
  }

  if (riskPoints >= 1) {
    return {
      label: "Moderate watchlist risk",
      note: `${notes[0]} This is a directional watchlist signal based on public activity patterns.`,
      level: "warning"
    };
  }

  return {
    label: "Low watchlist risk",
    note: "No strong watchlist-style activity patterns were inferred from these recent signatures.",
    level: "safe"
  };
}

function buildCompromiseSignals(data) {
  const notes = [];
  let riskPoints = 0;

  if (data.failedTransactions >= 5) {
    notes.push("Repeated failed transactions can be a warning sign of unsafe or unstable wallet activity.");
    riskPoints += 1;
  }

  if (data.balance < 0.01 && data.transactionTotal > 10) {
    notes.push("The wallet has activity but currently holds almost no SOL.");
    riskPoints += 1;
  }

  if (data.recentTransactions >= 20) {
    notes.push("Very rapid recent activity can sometimes appear in compromised or automated wallet flows.");
    riskPoints += 1;
  }

  if (data.failedRate >= 0.35 && data.transactionTotal >= 8) {
    notes.push("A large share of failed transactions increases compromise-style risk.");
    riskPoints += 1;
  }

  if (riskPoints >= 3) {
    return {
      label: "Elevated compromise risk",
      note: `${notes.join(" ")} SolPolice is surfacing compromise risk signals, not proving a wallet has been hacked.`,
      level: "danger"
    };
  }

  if (riskPoints >= 1) {
    return {
      label: "Moderate compromise risk",
      note: `${notes[0]} This should be treated as a caution signal, not definitive proof of compromise.`,
      level: "warning"
    };
  }

  return {
    label: "Low compromise risk",
    note: "No strong compromise-style pattern was inferred from the available RPC data.",
    level: "safe"
  };
}

function buildWalletAnalysis(wallet, balanceInSol, signatures, extraData = {}) {
  let score = 100;
  const reasons = [];
  const warnings = [];
  const transactionTotal = signatures.length;
  const failedTransactions = signatures.filter((item) => item.err).length;
  const failedRate = transactionTotal > 0 ? failedTransactions / transactionTotal : 0;
  const recentTransactions = signatures.filter((item) => {
    if (!item.blockTime) {
      return false;
    }

    const ageInHours = (Date.now() / 1000 - item.blockTime) / 3600;
    return ageInHours <= 24;
  }).length;

  if (balanceInSol < 0.01) {
    score -= 30;
    reasons.push({
      title: "Very low balance",
      impact: -30,
      level: "warning",
      detail: "This wallet holds less than 0.01 SOL, which can indicate inactivity, fresh setup, or drained funds."
    });
    warnings.push("Very low SOL balance detected. This wallet may be inactive or newly created.");
  }

  if (transactionTotal === 0) {
    score -= 20;
    reasons.push({
      title: "No transaction history",
      impact: -20,
      level: "warning",
      detail: "The wallet has no visible signatures, so there is no behavioral history to build trust from."
    });
    warnings.push("No transactions found for this wallet.");
  }

  if (transactionTotal >= 40) {
    score -= 20;
    reasons.push({
      title: "Heavy wallet activity",
      impact: -20,
      level: "warning",
      detail: "A high volume of recent signatures can indicate bot-like usage, farming, or aggressive operational activity."
    });
    warnings.push("High recent transaction activity detected.");
  }

  if (failedTransactions >= 3 || recentTransactions >= 15) {
    score -= 10;
    reasons.push({
      title: "Suspicious transaction pattern",
      impact: -10,
      level: "danger",
      detail: "Repeated failures or rapid recent activity can be a signal of probing, unstable scripts, or suspicious automation."
    });
    warnings.push("Suspicious pattern noticed from failed or very rapid recent transactions.");
  }

  if (failedRate >= 0.25 && transactionTotal >= 8) {
    score -= 10;
    reasons.push({
      title: "High failed-transaction ratio",
      impact: -10,
      level: "danger",
      detail: "A high share of failed signatures compared with total activity can indicate unstable scripts, probing, or wallet misuse."
    });
    warnings.push("A large share of this wallet's recent signatures have failed.");
  }

  if (extraData.walletAge && extraData.walletAge.ageInDays < 7 && transactionTotal > 0) {
    score -= 10;
    reasons.push({
      title: "New wallet (less than 7 days old)",
      impact: -10,
      level: "warning",
      detail: `This wallet's first activity was approximately ${extraData.walletAge.ageInDays} day(s) ago. New wallets carry higher risk due to limited trust history.`
    });
    warnings.push("This is a very new wallet with limited transaction history.");
  }

  if (extraData.tokenRisk) {
    const { reasons: tokenReasons, warnings: tokenWarnings } = extraData.tokenRisk;
    tokenReasons.forEach((r) => {
      score += r.impact;
      reasons.push(r);
    });
    tokenWarnings.forEach((w) => warnings.push(w));
  }

  if (extraData.scamResult) {
    const { reasons: scamReasons, warnings: scamWarnings } = extraData.scamResult;
    scamReasons.forEach((r) => {
      score += r.impact;
      reasons.push(r);
    });
    scamWarnings.forEach((w) => warnings.push(w));
  }

  score = Math.max(0, score);

  if (reasons.length === 0) {
    reasons.push({
      title: "No major risk triggers",
      impact: 0,
      level: "safe",
      detail: "This wallet did not trigger any of the main warning rules in the current SolPolice trust model."
    });
    warnings.push("No major warning signs were detected from these basic checks.");
  }

  if (transactionTotal > 0 && transactionTotal <= 3) {
    reasons.push({
      title: "Limited behavioral history",
      impact: 0,
      level: "warning",
      detail: "There are only a few visible signatures, so SolPolice has limited evidence and the trust signals should be treated carefully."
    });
  }

  const status = getRiskStatus(score);
  const confidence = getConfidenceLevel(transactionTotal, recentTransactions);
  const watched = buildWatchSignals({
    transactionTotal,
    recentTransactions,
    failedTransactions,
    failedRate
  });
  const compromised = buildCompromiseSignals({
    balance: balanceInSol,
    recentTransactions,
    failedTransactions,
    transactionTotal,
    failedRate
  });

  return {
    reportId: buildReportId(wallet),
    wallet,
    balanceSol: Number(balanceInSol.toFixed(4)),
    transactionCount: transactionTotal,
    tokenCount: extraData.tokenAccounts ? extraData.tokenAccounts.length : 0,
    score,
    status,
    confidence,
    reasons,
    warnings,
    breakdown: {
      startingScore: 100,
      deductions: reasons
        .filter((reason) => reason.impact < 0)
        .map((reason) => ({
          label: reason.title,
          value: reason.impact
        })),
      finalScore: score
    },
    watched,
    compromised,
    recentTransactions: signatures.slice(0, 3).map((tx) => ({
      signature: tx.signature,
      status: tx.err ? "Failed" : "Success",
      blockTime: tx.blockTime || null
    })),
    summary: {
      headline: score >= 80
        ? "This wallet looks healthy based on current trust checks."
        : score >= 50
          ? "This wallet has some trust issues that deserve a second look."
          : "This wallet shows multiple trust risks and should be treated carefully.",
      analyzedAt: new Date().toISOString()
    },
    methodology: {
      trustModel: "SolPolice heuristic trust model v2",
      note: "This report analyzes SOL balance, transaction patterns, token holdings authorities, and known risk signals. Treat it as a directional trust signal, not proof of compromise or surveillance."
    },
    shareReport: {
      title: "SolPolice Trust Report",
      summaryText: buildShareSummary(wallet, balanceInSol, score, status, confidence, watched, compromised, warnings),
      exportedAt: new Date().toISOString()
    }
  };
}

function buildWalletAnalysisWithReview(wallet, balanceInSol, signatures, extraData) {
  const analysis = buildWalletAnalysis(wallet, balanceInSol, signatures, extraData);
  const store = readStore();
  return applyManualReviewToAnalysis(analysis, getManualReviewForWallet(wallet, store));
}

function buildShareSummary(wallet, balanceInSol, score, status, confidence, watched, compromised, warnings, manualReview) {
  const lines = [
    "SolPolice Trust Report",
    `Wallet: ${wallet}`,
    `Report ID: ${buildReportId(wallet)}`,
    `Risk Score: ${score}/100 (${status.label})`,
    `Confidence: ${confidence.label}`,
    `SOL Balance: ${balanceInSol.toFixed(4)} SOL`,
    `Watchlist Risk: ${watched.label}`,
    `Compromise Risk: ${compromised.label}`,
    `Manual Review: ${manualReview ? manualReview.title : "No manual review yet"}`,
    `Top Warning: ${warnings[0] || "No major warning signs detected."}`
  ];

  return lines.join("\n");
}

function cloneAnalysis(analysis) {
  return JSON.parse(JSON.stringify(analysis));
}

function isRateLimitError(error) {
  const message = String(error?.message || "").toLowerCase();
  return message.includes("too many requests") || message.includes("429") || message.includes("rate limit");
}

function findStoredReport(wallet) {
  const store = readStore();
  return store.reports.find((report) => report.wallet === wallet) || null;
}

function buildFallbackAnalysisFromStoredReport(report, wallet) {
  if (!report) {
    return null;
  }

  return {
    reportId: report.reportId,
    wallet: report.wallet,
    balanceSol: 0,
    transactionCount: 0,
    score: report.score,
    status: report.status,
    confidence: report.confidence,
    reasons: [{
      title: "Cached trust report reused",
      impact: 0,
      level: "warning",
      detail: "SolPolice reused the most recent stored report because the live RPC is temporarily rate-limited."
    }],
    warnings: ["Live Solana RPC is rate-limited, so this report is using the latest stored SolPolice analysis."],
    breakdown: {
      startingScore: 100,
      deductions: [{
        label: "Cached report reused",
        value: 0
      }],
      finalScore: report.score
    },
    watched: report.watched || {
      label: "Moderate watchlist risk",
      note: "Watchlist risk could not be recomputed live because the RPC is rate-limited.",
      level: "warning"
    },
    compromised: report.compromised || {
      label: "Moderate compromise risk",
      note: "Compromise risk could not be recomputed live because the RPC is rate-limited.",
      level: "warning"
    },
    recentTransactions: [],
    summary: {
      headline: "SolPolice is showing the latest stored trust report because the live RPC is temporarily rate-limited.",
      analyzedAt: report.createdAt
    },
    methodology: {
      trustModel: "SolPolice heuristic trust model v1",
      note: "This fallback report is based on the last stored SolPolice analysis because the live Solana RPC is temporarily rate-limited."
    },
    shareReport: {
      title: "SolPolice Trust Report",
      summaryText: report.shareReport?.summaryText || `SolPolice reused the latest stored report for ${wallet} because the live RPC is rate-limited.`,
      exportedAt: new Date().toISOString()
    },
    manualReview: report.manualReview || normalizeManualReview(null),
    stale: true
  };
}

function buildReportId(wallet) {
  const walletPrefix = wallet.slice(0, 6).toUpperCase();
  const timestamp = Date.now().toString(36).toUpperCase();
  return `SP-${walletPrefix}-${timestamp}`;
}

function getConfidenceLevel(transactionTotal, recentTransactions) {
  if (transactionTotal >= 20 || recentTransactions >= 10) {
    return {
      level: "high",
      ...CONFIDENCE_LEVELS.high
    };
  }

  if (transactionTotal >= 5) {
    return {
      level: "medium",
      ...CONFIDENCE_LEVELS.medium
    };
  }

  return {
    level: "low",
    ...CONFIDENCE_LEVELS.low
  };
}

function handleRpcProxy(req, res) {
  if (!HELIUS_RPC_URL) {
    sendJson(res, 500, {
      error: "Missing HELIUS_RPC_URL. Set it in your environment before starting the proxy."
    });
    return;
  }

  let body = "";

  req.on("data", (chunk) => {
    body += chunk;
  });

  req.on("end", () => {
    try {
      const targetUrl = new URL(HELIUS_RPC_URL);
      const options = {
        method: "POST",
        hostname: targetUrl.hostname,
        path: targetUrl.pathname + targetUrl.search,
        headers: {
          "Content-Type": "application/json"
        }
      };

      const proxyReq = https.request(options, (proxyRes) => {
        let responseData = "";

        proxyRes.on("data", (chunk) => {
          responseData += chunk;
        });

        proxyRes.on("end", () => {
          res.writeHead(proxyRes.statusCode || 500, {
            "Content-Type": proxyRes.headers["content-type"] || "application/json",
            "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type"
          });
          res.end(responseData);
        });
      });

      proxyReq.on("error", (error) => {
        sendJson(res, 502, { error: `Proxy error: ${error.message}` });
      });

      proxyReq.write(body);
      proxyReq.end();
    } catch (error) {
      sendJson(res, 500, { error: `Proxy setup failed: ${error.message}` });
    }
  });
}

async function handleAnalyze(req, res) {
  let wallet = "";

  if (!HELIUS_RPC_URL) {
    sendJson(res, 500, {
      error: "Missing HELIUS_RPC_URL. Set it in your environment before starting the proxy."
    });
    return;
  }

  try {
    const body = await readJsonBody(req);
    wallet = String(body.wallet || "").trim();

    if (!wallet) {
      sendJson(res, 400, { error: "Wallet address is required." });
      return;
    }

    if (!isValidSolanaAddress(wallet)) {
      sendJson(res, 400, { error: "Invalid wallet address." });
      return;
    }

    const cachedAnalysis = getCachedAnalysis(wallet);

    if (cachedAnalysis) {
      const store = readStore();
      const freshManualReview = getManualReviewForWallet(wallet, store);
      sendJson(res, 200, applyManualReviewToAnalysis(cloneAnalysis(cachedAnalysis), freshManualReview));
      return;
    }

    const [balanceData, signaturesData, tokenAccounts] = await Promise.all([
      callHeliusRpc("getBalance", [wallet]),
      callHeliusRpc("getSignaturesForAddress", [wallet, { limit: 100 }]),
      fetchTokenHoldings(wallet).catch(() => [])
    ]);

    const balanceInSol = (balanceData.value || 0) / LAMPORTS_PER_SOL;
    const signatures = Array.isArray(signaturesData) ? signaturesData : [];

    const mints = tokenAccounts
      .map((ta) => ta.account?.data?.parsed?.info?.mint)
      .filter(Boolean);
    const authorityData = mints.length > 0
      ? await checkTokenAuthorities(mints).catch(() => ({}))
      : {};

    const walletAge = getWalletAge(signatures);
    const tokenRisk = analyzeTokenRisk(tokenAccounts, authorityData, wallet);
    const scamResult = analyzeScamProgramInteractions(signatures);

    const analysis = buildWalletAnalysisWithReview(wallet, balanceInSol, signatures, {
      tokenAccounts,
      authorityData,
      walletAge,
      tokenRisk,
      scamResult
    });
    setCachedAnalysis(wallet, cloneAnalysis(analysis));
    persistAnalysis(analysis);

    sendJson(res, 200, analysis);
  } catch (error) {
    try {
      if (wallet && isRateLimitError(error)) {
        const cachedAnalysis = getCachedAnalysis(wallet);

        if (cachedAnalysis) {
          sendJson(res, 200, {
            ...cloneAnalysis(cachedAnalysis),
            stale: true,
            summary: {
              ...cachedAnalysis.summary,
              headline: "Live RPC is rate-limited, so SolPolice reused a recent trust report."
            },
            methodology: {
              ...cachedAnalysis.methodology,
              note: "This report was served from SolPolice cache because the live Solana RPC is temporarily rate-limited."
            }
          });
          return;
        }

        const storedReport = findStoredReport(wallet);
        const fallbackAnalysis = buildFallbackAnalysisFromStoredReport(storedReport, wallet);

        if (fallbackAnalysis) {
          sendJson(res, 200, fallbackAnalysis);
          return;
        }

        sendJson(res, 429, {
          error: "The Solana RPC is temporarily rate-limited. Wait a moment or add a dedicated RPC for steadier results."
        });
        return;
      }
    } catch (fallbackError) {
      // If fallback preparation fails, return the original error below.
    }

    sendJson(res, 500, { error: error.message || "Wallet analysis failed." });
  }
}

function handleGetReports(res) {
  const store = readStore();
  sendJson(res, 200, { reports: store.reports });
}

function handleGetWatchlist(res) {
  const store = readStore();
  sendJson(res, 200, { watchlist: store.watchlist });
}

async function handleSaveReview(req, res) {
  try {
    const body = await readJsonBody(req);
    const wallet = String(body.wallet || "").trim();
    const label = String(body.label || "").trim();
    const note = String(body.note || "").trim();

    if (!wallet || !isValidSolanaAddress(wallet)) {
      sendJson(res, 400, { error: "A valid wallet address is required." });
      return;
    }

    if (!ALLOWED_REVIEW_LABELS.includes(label)) {
      sendJson(res, 400, { error: "Invalid review label." });
      return;
    }

    const store = readStore();
    const reviewRecord = {
      wallet,
      label,
      note,
      updatedAt: new Date().toISOString()
    };

    store.reviews = [reviewRecord, ...store.reviews.filter((item) => item.wallet !== wallet)];

    store.reports = store.reports.map((report) => (
      report.wallet === wallet
        ? { ...report, manualReview: normalizeManualReview(reviewRecord) }
        : report
    ));

    store.watchlist = store.watchlist.map((entry) => (
      entry.wallet === wallet
        ? { ...entry, manualReview: normalizeManualReview(reviewRecord) }
        : entry
    ));

    writeStore(store);

    sendJson(res, 200, {
      message: "Manual review saved.",
      manualReview: normalizeManualReview(reviewRecord)
    });
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Failed to save manual review." });
  }
}

const server = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    res.end();
    return;
  }

  if (req.method === "POST" && req.url === "/rpc") {
    handleRpcProxy(req, res);
    return;
  }

  if (req.method === "POST" && req.url === "/analyze") {
    handleAnalyze(req, res);
    return;
  }

  if (req.method === "POST" && req.url === "/review") {
    handleSaveReview(req, res);
    return;
  }

  if (req.method === "GET" && req.url === "/health") {
    sendJson(res, 200, { status: "ok" });
    return;
  }

  if (req.method === "GET" && req.url === "/reports") {
    handleGetReports(res);
    return;
  }

  if (req.method === "GET" && req.url === "/watchlist") {
    handleGetWatchlist(res);
    return;
  }

  if (req.method === "GET" && handleStaticRequest(req, res)) {
    return;
  }

  send404(res);
});

server.listen(PORT, () => {
  console.log(`SolPolice RPC proxy listening on http://localhost:${PORT}`);
});
