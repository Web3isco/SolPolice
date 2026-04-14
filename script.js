// Replace this with your secure Helius browser-safe RPC URL if you want it stored in code.
const CUSTOM_RPC_URL = "";
const RPC_ENDPOINTS = [
  CUSTOM_RPC_URL,
  "https://api.mainnet.solana.com",
  "https://api.mainnet-beta.solana.com"
].filter(Boolean);
const LAMPORTS_PER_SOL = 1_000_000_000;
const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]+$/;
const REQUEST_TIMEOUT_MS = 12000;
const SAMPLE_WALLET = "Vote111111111111111111111111111111111111111";

const walletForm = document.getElementById("walletForm");
const walletInput = document.getElementById("walletInput");
const analyzeButton = document.getElementById("analyzeButton");
const sampleWalletButton = document.getElementById("sampleWalletButton");
const themeToggle = document.getElementById("themeToggle");
const feedbackMessage = document.getElementById("feedbackMessage");
const resultSection = document.getElementById("resultSection");
const statusBadge = document.getElementById("statusBadge");
const walletAddress = document.getElementById("walletAddress");
const walletBalance = document.getElementById("walletBalance");
const riskScore = document.getElementById("riskScore");
const transactionCount = document.getElementById("transactionCount");
const warningsList = document.getElementById("warningsList");
const transactionsList = document.getElementById("transactionsList");
const scoreFill = document.getElementById("scoreFill");
const scoreStatusText = document.getElementById("scoreStatusText");
const watchedStatus = document.getElementById("watchedStatus");
const watchedNote = document.getElementById("watchedNote");
const compromisedStatus = document.getElementById("compromisedStatus");
const compromisedNote = document.getElementById("compromisedNote");

loadThemePreference();

walletForm.addEventListener("submit", handleAnalyze);
sampleWalletButton.addEventListener("click", fillSampleWallet);
themeToggle.addEventListener("click", toggleTheme);

async function handleAnalyze(event) {
  event.preventDefault();

  const wallet = walletInput.value.trim();

  if (!wallet) {
    showFeedback("Please paste a wallet address before analyzing.");
    resultSection.classList.add("hidden");
    return;
  }

  if (!isValidSolanaAddress(wallet)) {
    showFeedback("Invalid wallet address");
    resultSection.classList.add("hidden");
    return;
  }

  setLoadingState(true);
  showFeedback("Analyzing...");

  try {
    // Fetch balance and signatures together for a faster result.
    const [balanceData, signaturesData] = await Promise.all([
      callSolanaRpc("getBalance", [wallet]),
      callSolanaRpc("getSignaturesForAddress", [wallet, { limit: 50 }])
    ]);

    const balanceInSol = (balanceData.value || 0) / LAMPORTS_PER_SOL;
    const signatures = Array.isArray(signaturesData) ? signaturesData : [];
    const analysis = buildRiskAnalysis(balanceInSol, signatures);

    renderResults(wallet, balanceInSol, signatures, analysis);
    showFeedback("Analysis complete.");
  } catch (error) {
    console.error("Wallet analysis failed:", error);
    resultSection.classList.add("hidden");

    if (isInvalidAddressError(error)) {
      showFeedback("Invalid wallet address");
    } else {
      showFeedback(error.userMessage || "Network issue. Please try again in a moment.");
    }
  } finally {
    setLoadingState(false);
  }
}

function isValidSolanaAddress(address) {
  return BASE58_REGEX.test(address) && address.length >= 32 && address.length <= 44;
}

async function callSolanaRpc(method, params) {
  const endpoints = getRpcEndpoints();
  let lastError = null;

  for (const endpoint of endpoints) {
    try {
      const result = await callRpcWithEndpoint(endpoint, method, params);
      return result;
    } catch (error) {
      lastError = normalizeFetchError(error, endpoint);
    }
  }

  throw lastError || new Error("Unable to reach Solana RPC");
}

async function callRpcWithEndpoint(endpoint, method, params) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      signal: controller.signal,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method,
        params
      })
    });

    if (!response.ok) {
      throw createRpcError(response.status, endpoint);
    }

    const payload = await response.json();

    if (payload.error) {
      const rpcError = new Error(payload.error.message || "RPC returned an error");
      rpcError.userMessage = payload.error.message || "RPC returned an error";
      throw rpcError;
    }

    return payload.result;
  } finally {
    clearTimeout(timeoutId);
  }
}

function createRpcError(status, endpoint) {
  const activeCustomRpc = getActiveCustomRpcUrl();
  const error = new Error(`RPC request failed with status ${status} from ${endpoint}`);

  if (status === 403) {
    error.userMessage = endpoint === activeCustomRpc
      ? "Your custom RPC blocked this browser request. Check that you copied the secure frontend URL."
      : "The public Solana RPC blocked this request. Configure a secure browser-safe RPC URL in the code.";
  } else if (status === 429) {
    error.userMessage = "Rate limit reached on Solana RPC. Please wait a little and try again.";
  } else {
    error.userMessage = "Solana RPC is temporarily unavailable. Please try again in a moment.";
  }

  return error;
}

function normalizeFetchError(error, endpoint) {
  const activeCustomRpc = getActiveCustomRpcUrl();

  if (error.name === "AbortError") {
    const timeoutError = new Error(`Request timed out for ${endpoint}`);
    timeoutError.userMessage = "The Solana RPC is taking too long to respond. Please retry.";
    return timeoutError;
  }

  if (error.userMessage) {
    return error;
  }

  const networkError = new Error(error.message || `Network error while connecting to ${endpoint}`);
  networkError.userMessage = endpoint === activeCustomRpc
    ? "Browser could not reach your custom RPC endpoint. Please check the URL and try again."
    : "Browser could not reach the Solana RPC endpoint. Configure a secure browser-safe RPC URL in the code.";
  return networkError;
}

function isInvalidAddressError(error) {
  const message = String(error?.message || "").toLowerCase();
  return message.includes("invalid") || message.includes("base58");
}

function buildRiskAnalysis(balance, signatures) {
  let score = 100;
  const warnings = [];
  const transactionTotal = signatures.length;
  const failedTransactions = signatures.filter((item) => item.err).length;
  const recentTransactions = signatures.filter((item) => {
    if (!item.blockTime) {
      return false;
    }

    const ageInHours = (Date.now() / 1000 - item.blockTime) / 3600;
    return ageInHours <= 24;
  }).length;

  if (balance < 0.01) {
    score -= 30;
    warnings.push("Very low SOL balance detected. This wallet may be inactive or newly created.");
  }

  if (transactionTotal === 0) {
    score -= 20;
    warnings.push("No transactions found for this wallet.");
  }

  if (transactionTotal >= 40) {
    score -= 20;
    warnings.push("High recent transaction activity detected.");
  }

  if (failedTransactions >= 3 || recentTransactions >= 15) {
    score -= 10;
    warnings.push("Suspicious pattern noticed from failed or very rapid recent transactions.");
  }

  score = Math.max(0, score);

  if (warnings.length === 0) {
    warnings.push("No major warning signs were detected from these basic checks.");
  }

  const watchSignals = buildWatchSignals({
    transactionTotal,
    recentTransactions,
    failedTransactions
  });

  const compromiseSignals = buildCompromiseSignals({
    balance,
    recentTransactions,
    failedTransactions,
    transactionTotal
  });

  return {
    score,
    warnings,
    transactionTotal,
    status: getRiskStatus(score),
    watched: watchSignals,
    compromised: compromiseSignals
  };
}

function buildWatchSignals(data) {
  const notes = [];

  if (data.recentTransactions >= 15) {
    notes.push("The wallet has unusually heavy activity in the last 24 hours.");
  }

  if (data.failedTransactions >= 3) {
    notes.push("Several failed transactions may suggest repeated probing or testing.");
  }

  if (data.transactionTotal >= 40) {
    notes.push("The wallet shows a high volume of recent signatures.");
  }

  if (notes.length >= 2) {
    return {
      label: "Likely being watched",
      note: notes.join(" "),
      className: "signal-badge-danger"
    };
  }

  if (notes.length === 1) {
    return {
      label: "Possibly being watched",
      note: notes[0],
      className: "signal-badge-warning"
    };
  }

  return {
    label: "No strong signs",
    note: "No obvious watch-style behavior was inferred from these recent signatures.",
    className: "signal-badge-safe"
  };
}

function buildCompromiseSignals(data) {
  const notes = [];

  if (data.failedTransactions >= 5) {
    notes.push("Repeated failed transactions can be a warning sign of unsafe or unstable wallet activity.");
  }

  if (data.balance < 0.01 && data.transactionTotal > 10) {
    notes.push("The wallet has activity but currently holds almost no SOL.");
  }

  if (data.recentTransactions >= 20) {
    notes.push("Very rapid recent activity can sometimes appear in compromised or automated wallet flows.");
  }

  if (notes.length >= 2) {
    return {
      label: "Possible compromise",
      note: notes.join(" "),
      className: "signal-badge-danger"
    };
  }

  return {
    label: "No strong signs",
    note: notes[0] || "No strong compromise pattern was inferred from the available RPC data.",
    className: notes[0] ? "signal-badge-warning" : "signal-badge-safe"
  };
}

function getRiskStatus(score) {
  if (score >= 80) {
    return {
      label: "\u2705 Safe",
      className: "status-safe",
      scoreText: "Safe zone"
    };
  }

  if (score >= 50) {
    return {
      label: "\u26A0\uFE0F Risky",
      className: "status-risky",
      scoreText: "Needs review"
    };
  }

  return {
    label: "\uD83D\uDEA8 High Risk",
    className: "status-high-risk",
    scoreText: "High-risk zone"
  };
}

function renderResults(wallet, balance, signatures, analysis) {
  resultSection.classList.remove("hidden");
  walletAddress.textContent = wallet;
  walletBalance.textContent = `${balance.toFixed(4)} SOL`;
  riskScore.textContent = `${analysis.score} / 100`;
  transactionCount.textContent = String(analysis.transactionTotal);
  statusBadge.textContent = analysis.status.label;
  statusBadge.className = `status-badge ${analysis.status.className}`;
  scoreStatusText.textContent = analysis.status.scoreText;
  scoreFill.style.width = `${analysis.score}%`;
  watchedStatus.textContent = analysis.watched.label;
  watchedStatus.className = `signal-value signal-badge ${analysis.watched.className}`;
  watchedNote.textContent = analysis.watched.note;
  compromisedStatus.textContent = analysis.compromised.label;
  compromisedStatus.className = `signal-value signal-badge ${analysis.compromised.className}`;
  compromisedNote.textContent = analysis.compromised.note;

  warningsList.innerHTML = "";
  analysis.warnings.forEach((warning) => {
    const item = document.createElement("li");
    item.textContent = warning;
    warningsList.appendChild(item);
  });

  transactionsList.innerHTML = "";

  if (signatures.length === 0) {
    const item = document.createElement("li");
    item.textContent = "No recent transactions available.";
    transactionsList.appendChild(item);
    return;
  }

  signatures.slice(0, 3).forEach((tx) => {
    const item = document.createElement("li");
    const signaturePreview = `${tx.signature.slice(0, 12)}...${tx.signature.slice(-12)}`;
    const txTime = tx.blockTime
      ? new Date(tx.blockTime * 1000).toLocaleString()
      : "Time unavailable";
    const txStatus = tx.err ? "Failed" : "Success";

    item.innerHTML = `
      <a
        class="tx-link"
        href="https://solscan.io/tx/${tx.signature}"
        target="_blank"
        rel="noopener noreferrer"
      >
        ${signaturePreview}
      </a>
      <br>
      <span>${txStatus} \u2022 ${txTime}</span>
    `;

    transactionsList.appendChild(item);
  });
}

function getRpcEndpoints() {
  const activeCustomRpc = getActiveCustomRpcUrl();

  if (activeCustomRpc) {
    return [activeCustomRpc];
  }

  return [...RPC_ENDPOINTS];
}

function getActiveCustomRpcUrl() {
  return CUSTOM_RPC_URL || getStoredRpcUrl();
}

function showFeedback(message) {
  feedbackMessage.textContent = message;
}

function setLoadingState(isLoading) {
  analyzeButton.disabled = isLoading;
  analyzeButton.textContent = isLoading ? "Analyzing..." : "Analyze Wallet";
}

function fillSampleWallet() {
  walletInput.value = SAMPLE_WALLET;
  showFeedback("Sample wallet loaded. Click Analyze Wallet to run a demo.");
}

function getStoredRpcUrl() {
  try {
    return localStorage.getItem("solana-risk-checker-rpc-url") || "";
  } catch (error) {
    return "";
  }
}

function loadThemePreference() {
  try {
    const savedTheme = localStorage.getItem("solana-risk-checker-theme");

    if (savedTheme === "light") {
      document.body.classList.add("light-theme");
      themeToggle.textContent = "Dark Mode";
      themeToggle.setAttribute("aria-pressed", "true");
    }
  } catch (error) {
    console.warn("Could not load theme preference:", error);
  }
}

function toggleTheme() {
  const isLightTheme = document.body.classList.toggle("light-theme");
  themeToggle.textContent = isLightTheme ? "Dark Mode" : "Light Mode";
  themeToggle.setAttribute("aria-pressed", String(isLightTheme));

  try {
    localStorage.setItem("solana-risk-checker-theme", isLightTheme ? "light" : "dark");
  } catch (error) {
    console.warn("Could not save theme preference:", error);
  }
}
