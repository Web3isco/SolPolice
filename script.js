// GitHub Pages mode:
// We call Alchemy directly from the browser so the app works as a static site.
// Rotate this endpoint after the hackathon if you do not want it exposed long-term.
const ALCHEMY_RPC_URL = "https://solana-mainnet.g.alchemy.com/v2/Hv2MIkIIADLJ1N68QDGft";
const LAMPORTS_PER_SOL = 1_000_000_000;
const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]+$/;
const REQUEST_TIMEOUT_MS = 12000;
const SAMPLE_WALLET = "Vote111111111111111111111111111111111111111";

const walletForm = document.getElementById("walletForm");
const walletInput = document.getElementById("walletInput");
const analyzeButton = document.getElementById("analyzeButton");
const sampleWalletButton = document.getElementById("sampleWalletButton");
const themeToggle = document.getElementById("themeToggle");
const copyReportButton = document.getElementById("copyReportButton");
const downloadReportButton = document.getElementById("downloadReportButton");
const saveReviewButton = document.getElementById("saveReviewButton");
const feedbackMessage = document.getElementById("feedbackMessage");
const resultSection = document.getElementById("resultSection");
const statusBadge = document.getElementById("statusBadge");
const reportId = document.getElementById("reportId");
const walletAddress = document.getElementById("walletAddress");
const walletBalance = document.getElementById("walletBalance");
const riskScore = document.getElementById("riskScore");
const transactionCount = document.getElementById("transactionCount");
const breakdownList = document.getElementById("breakdownList");
const reasonsList = document.getElementById("reasonsList");
const warningsList = document.getElementById("warningsList");
const transactionsList = document.getElementById("transactionsList");
const recentReportsList = document.getElementById("recentReportsList");
const watchlistList = document.getElementById("watchlistList");
const scoreFill = document.getElementById("scoreFill");
const scoreStatusText = document.getElementById("scoreStatusText");
const reportHeadline = document.getElementById("reportHeadline");
const reportOutput = document.getElementById("reportOutput");
const methodologyNote = document.getElementById("methodologyNote");
const confidenceStatus = document.getElementById("confidenceStatus");
const confidenceNote = document.getElementById("confidenceNote");
const manualReviewStatus = document.getElementById("manualReviewStatus");
const manualReviewNote = document.getElementById("manualReviewNote");
const watchedStatus = document.getElementById("watchedStatus");
const watchedNote = document.getElementById("watchedNote");
const compromisedStatus = document.getElementById("compromisedStatus");
const compromisedNote = document.getElementById("compromisedNote");
const reviewLabel = document.getElementById("reviewLabel");
const reviewNoteInput = document.getElementById("reviewNoteInput");

let latestReportText = "";

loadThemePreference();
renderStaticOnlyPanels();

walletForm.addEventListener("submit", handleAnalyze);
analyzeButton.addEventListener("click", handleAnalyze);
sampleWalletButton.addEventListener("click", fillSampleWallet);
themeToggle.addEventListener("click", toggleTheme);
copyReportButton.addEventListener("click", copyReport);
downloadReportButton.addEventListener("click", downloadReport);
saveReviewButton.addEventListener("click", explainManualReviewUnavailable);
walletInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    handleAnalyze(event);
  }
});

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
    const analysis = await analyzeWallet(wallet);
    renderResults(analysis);
    showFeedback("Analysis complete.");
    requestAnimationFrame(() => {
      resultSection.scrollIntoView({ behavior: "auto", block: "start" });
      window.location.hash = "resultSection";
    });
  } catch (error) {
    console.error("Wallet analysis failed:", error);
    resultSection.classList.add("hidden");
    showFeedback(error.userMessage || "Network issue. Please try again in a moment.");
  } finally {
    setLoadingState(false);
  }
}

function isValidSolanaAddress(address) {
  return BASE58_REGEX.test(address) && address.length >= 32 && address.length <= 44;
}

async function analyzeWallet(wallet) {
  const [balanceData, signaturesData] = await Promise.all([
    callAlchemyRpc("getBalance", [wallet]),
    callAlchemyRpc("getSignaturesForAddress", [wallet, { limit: 50 }])
  ]);

  const balanceInSol = (balanceData.value || 0) / LAMPORTS_PER_SOL;
  const signatures = Array.isArray(signaturesData) ? signaturesData : [];
  return buildWalletAnalysis(wallet, balanceInSol, signatures);
}

async function callAlchemyRpc(method, params) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(ALCHEMY_RPC_URL, {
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

    const payload = await response.json();

    if (!response.ok) {
      const error = new Error(payload.error?.message || `RPC request failed with status ${response.status}`);
      error.userMessage = response.status === 429
        ? "Too many requests for this RPC right now. Please wait a little and try again."
        : "Alchemy RPC is temporarily unavailable. Please try again in a moment.";
      throw error;
    }

    if (payload.error) {
      const error = new Error(payload.error.message || "RPC returned an error");
      error.userMessage = payload.error.message || "RPC returned an error";
      throw error;
    }

    return payload.result;
  } catch (error) {
    if (error.name === "AbortError") {
      error.userMessage = "The Solana RPC is taking too long to respond. Please retry.";
    } else if (!error.userMessage) {
      error.userMessage = "Browser could not reach the Alchemy Solana RPC endpoint.";
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

function buildWalletAnalysis(wallet, balanceInSol, signatures) {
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
      detail: "This wallet holds less than 0.01 SOL, which can indicate inactivity, fresh setup, or drained funds."
    });
    warnings.push("Very low SOL balance detected. This wallet may be inactive or newly created.");
  }

  if (transactionTotal === 0) {
    score -= 20;
    reasons.push({
      title: "No transaction history",
      impact: -20,
      detail: "The wallet has no visible signatures, so there is no behavioral history to build trust from."
    });
    warnings.push("No transactions found for this wallet.");
  }

  if (transactionTotal >= 40) {
    score -= 20;
    reasons.push({
      title: "Heavy wallet activity",
      impact: -20,
      detail: "A high volume of recent signatures can indicate bot-like usage, farming, or aggressive operational activity."
    });
    warnings.push("High recent transaction activity detected.");
  }

  if (failedTransactions >= 3 || recentTransactions >= 15) {
    score -= 10;
    reasons.push({
      title: "Suspicious transaction pattern",
      impact: -10,
      detail: "Repeated failures or rapid recent activity can be a signal of probing, unstable scripts, or suspicious automation."
    });
    warnings.push("Suspicious pattern noticed from failed or very rapid recent transactions.");
  }

  if (failedRate >= 0.25 && transactionTotal >= 8) {
    score -= 10;
    reasons.push({
      title: "High failed-transaction ratio",
      impact: -10,
      detail: "A high share of failed signatures compared with total activity can indicate unstable scripts, probing, or wallet misuse."
    });
    warnings.push("A large share of this wallet's recent signatures have failed.");
  }

  score = Math.max(0, score);

  if (reasons.length === 0) {
    reasons.push({
      title: "No major risk triggers",
      impact: 0,
      detail: "This wallet did not trigger any of the main warning rules in the current SolPolice trust model."
    });
    warnings.push("No major warning signs were detected from these basic checks.");
  }

  if (transactionTotal > 0 && transactionTotal <= 3) {
    reasons.push({
      title: "Limited behavioral history",
      impact: 0,
      detail: "There are only a few visible signatures, so SolPolice has limited evidence and the trust signals should be treated carefully."
    });
  }

  const status = getRiskStatus(score);
  const confidence = getConfidenceLevel(transactionTotal, recentTransactions);
  const watched = buildWatchSignals({ transactionTotal, recentTransactions, failedTransactions, failedRate });
  const compromised = buildCompromiseSignals({ balance: balanceInSol, recentTransactions, failedTransactions, transactionTotal, failedRate });
  const reportIdValue = buildReportId(wallet);
  const manualReview = {
    label: "unreviewed",
    title: "Static mode only",
    note: "Manual reviews are disabled in the static GitHub Pages version of SolPolice."
  };

  const analysis = {
    reportId: reportIdValue,
    wallet,
    balanceSol: Number(balanceInSol.toFixed(4)),
    transactionCount: transactionTotal,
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
      trustModel: "SolPolice heuristic trust model v1",
      note: "This report is based on public wallet activity patterns and should be treated as a directional trust signal, not proof of compromise or surveillance."
    },
    shareReport: {
      title: "SolPolice Trust Report",
      summaryText: "",
      exportedAt: new Date().toISOString()
    },
    manualReview
  };

  analysis.shareReport.summaryText = buildShareSummary(analysis);
  return analysis;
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

function getRiskStatus(score) {
  if (score >= 80) {
    return { label: "Safe", level: "safe", scoreText: "Safe zone" };
  }

  if (score >= 50) {
    return { label: "Risky", level: "warning", scoreText: "Needs review" };
  }

  return { label: "High Risk", level: "danger", scoreText: "High-risk zone" };
}

function getConfidenceLevel(transactionTotal, recentTransactions) {
  if (transactionTotal >= 20 || recentTransactions >= 10) {
    return {
      level: "high",
      label: "High confidence",
      detail: "The wallet has enough visible activity for SolPolice to form a stronger trust opinion."
    };
  }

  if (transactionTotal >= 5) {
    return {
      level: "medium",
      label: "Medium confidence",
      detail: "The wallet has some visible history, but the trust report should still be treated as directional."
    };
  }

  return {
    level: "low",
    label: "Low confidence",
    detail: "There is limited wallet history, so SolPolice has less behavioral evidence to work with."
  };
}

function buildReportId(wallet) {
  const walletPrefix = wallet.slice(0, 6).toUpperCase();
  const timestamp = Date.now().toString(36).toUpperCase();
  return `SP-${walletPrefix}-${timestamp}`;
}

function buildShareSummary(analysis) {
  return [
    "SolPolice Trust Report",
    `Wallet: ${analysis.wallet}`,
    `Report ID: ${analysis.reportId}`,
    `Risk Score: ${analysis.score}/100 (${analysis.status.label})`,
    `Confidence: ${analysis.confidence.label}`,
    `SOL Balance: ${analysis.balanceSol.toFixed(4)} SOL`,
    `Watchlist Risk: ${analysis.watched.label}`,
    `Compromise Risk: ${analysis.compromised.label}`,
    `Top Warning: ${analysis.warnings[0] || "No major warning signs detected."}`
  ].join("\n");
}

function renderResults(analysis) {
  resultSection.classList.remove("hidden");
  resultSection.classList.add("is-visible");
  reportId.textContent = analysis.reportId;
  walletAddress.textContent = analysis.wallet;
  walletBalance.textContent = `${analysis.balanceSol.toFixed(4)} SOL`;
  riskScore.textContent = `${analysis.score} / 100`;
  transactionCount.textContent = String(analysis.transactionCount);
  statusBadge.textContent = formatStatusLabel(analysis.status.label);
  statusBadge.className = `status-badge ${toStatusClassName(analysis.status.level)}`;
  scoreStatusText.textContent = analysis.status.scoreText;
  scoreFill.style.width = `${analysis.score}%`;
  confidenceStatus.textContent = analysis.confidence.label;
  confidenceStatus.className = `signal-value signal-badge ${toSignalBadgeClass(analysis.confidence.level)}`;
  confidenceNote.textContent = analysis.confidence.detail;
  manualReviewStatus.textContent = analysis.manualReview.title;
  manualReviewStatus.className = "signal-value signal-badge signal-badge-warning";
  manualReviewNote.textContent = analysis.manualReview.note;
  reviewLabel.value = "under_review";
  reviewNoteInput.value = "";
  watchedStatus.textContent = analysis.watched.label;
  watchedStatus.className = `signal-value signal-badge ${toSignalBadgeClass(analysis.watched.level)}`;
  watchedNote.textContent = analysis.watched.note;
  compromisedStatus.textContent = analysis.compromised.label;
  compromisedStatus.className = `signal-value signal-badge ${toSignalBadgeClass(analysis.compromised.level)}`;
  compromisedNote.textContent = analysis.compromised.note;
  latestReportText = analysis.shareReport.summaryText;
  reportHeadline.textContent = analysis.summary.headline;
  methodologyNote.textContent = `${analysis.methodology.note} Static mode is active for this GitHub Pages build.`;
  reportOutput.value = analysis.shareReport.summaryText;

  breakdownList.innerHTML = "";
  const startingScoreItem = document.createElement("li");
  startingScoreItem.textContent = `Starting score: ${analysis.breakdown.startingScore}`;
  breakdownList.appendChild(startingScoreItem);

  analysis.breakdown.deductions.forEach((entry) => {
    const item = document.createElement("li");
    item.textContent = `${entry.label}: ${entry.value}`;
    breakdownList.appendChild(item);
  });

  const finalScoreItem = document.createElement("li");
  finalScoreItem.innerHTML = `<strong>Final score: ${analysis.breakdown.finalScore}</strong>`;
  breakdownList.appendChild(finalScoreItem);

  reasonsList.innerHTML = "";
  analysis.reasons.forEach((reason) => {
    const item = document.createElement("li");
    const impactPrefix = reason.impact < 0 ? "" : "+";
    item.innerHTML = `<strong>${reason.title} (${impactPrefix}${reason.impact})</strong><br><span>${reason.detail}</span>`;
    reasonsList.appendChild(item);
  });

  warningsList.innerHTML = "";
  analysis.warnings.forEach((warning) => {
    const item = document.createElement("li");
    item.textContent = warning;
    warningsList.appendChild(item);
  });

  transactionsList.innerHTML = "";

  if (analysis.recentTransactions.length === 0) {
    const item = document.createElement("li");
    item.textContent = "No recent transactions available.";
    transactionsList.appendChild(item);
    return;
  }

  analysis.recentTransactions.forEach((tx) => {
    const item = document.createElement("li");
    const signaturePreview = `${tx.signature.slice(0, 12)}...${tx.signature.slice(-12)}`;
    const txTime = tx.blockTime ? new Date(tx.blockTime * 1000).toLocaleString() : "Time unavailable";
    item.innerHTML = `
      <a class="tx-link" href="https://solscan.io/tx/${tx.signature}" target="_blank" rel="noopener noreferrer">
        ${signaturePreview}
      </a>
      <br>
      <span>${tx.status} • ${txTime}</span>
    `;
    transactionsList.appendChild(item);
  });
}

function renderStaticOnlyPanels() {
  recentReportsList.innerHTML = "<li>Recent stored reports are disabled in the static GitHub Pages version.</li>";
  watchlistList.innerHTML = "<li>Watchlist history is disabled in the static GitHub Pages version.</li>";
  reviewNoteInput.placeholder = "Manual review notes are disabled in the static GitHub Pages version.";
  reviewNoteInput.disabled = true;
  reviewLabel.disabled = true;
}

function formatStatusLabel(label) {
  if (label === "Safe") {
    return "Safe";
  }

  if (label === "Risky") {
    return "Risky";
  }

  return "High Risk";
}

function toStatusClassName(level) {
  if (level === "safe") {
    return "status-safe";
  }

  if (level === "warning") {
    return "status-risky";
  }

  return "status-high-risk";
}

function toSignalBadgeClass(level) {
  if (level === "safe") {
    return "signal-badge-safe";
  }

  if (level === "warning") {
    return "signal-badge-warning";
  }

  return "signal-badge-danger";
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

async function copyReport() {
  if (!latestReportText) {
    showFeedback("Analyze a wallet first to generate a trust report.");
    return;
  }

  try {
    await navigator.clipboard.writeText(latestReportText);
    showFeedback("Trust report copied to your clipboard.");
  } catch (error) {
    showFeedback("Could not copy the report automatically. You can select and copy it manually.");
  }
}

function downloadReport() {
  if (!latestReportText) {
    showFeedback("Analyze a wallet first to generate a trust report.");
    return;
  }

  const blob = new Blob([latestReportText], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const timestamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  link.href = url;
  link.download = `solpolice-report-${timestamp}.txt`;
  link.click();
  URL.revokeObjectURL(url);
  showFeedback("Trust report downloaded.");
}

function explainManualReviewUnavailable() {
  showFeedback("Manual review is only available in the backend-hosted SolPolice version.");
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
