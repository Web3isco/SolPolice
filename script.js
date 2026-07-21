const API_BASE = window.location.origin;
const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]+$/;
const REQUEST_TIMEOUT_MS = 15000;
const SAMPLE_WALLET = "Vote111111111111111111111111111111111111111";

const walletForm = document.getElementById("walletForm");
const walletInput = document.getElementById("walletInput");
const analyzeButton = document.getElementById("analyzeButton");
const sampleWalletButton = document.getElementById("sampleWalletButton");
const connectWalletButton = document.getElementById("connectWalletButton");
const disconnectWalletButton = document.getElementById("disconnectWalletButton");
const walletStatus = document.getElementById("walletStatus");
const walletStatusIcon = document.getElementById("walletStatusIcon");
const walletStatusText = document.getElementById("walletStatusText");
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
const tokenCount = document.getElementById("tokenCount");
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
let connectedWallet = null;

loadThemePreference();
loadServerPanels();
initWalletConnection();

walletForm.addEventListener("submit", handleAnalyze);
analyzeButton.addEventListener("click", handleAnalyze);
sampleWalletButton.addEventListener("click", fillSampleWallet);
themeToggle.addEventListener("click", toggleTheme);
copyReportButton.addEventListener("click", copyReport);
downloadReportButton.addEventListener("click", downloadReport);
saveReviewButton.addEventListener("click", saveManualReview);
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
    const feedbackMsg = analysis.stale
      ? "Showing cached results (RPC rate-limited). Live data will resume shortly."
      : "Analysis complete.";
    showFeedback(feedbackMsg);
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
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({ wallet })
    });

    const data = await response.json();

    if (!response.ok) {
      const error = new Error(data.error || `Server returned ${response.status}`);
      error.userMessage = response.status === 429
        ? "Too many requests right now. Please wait a moment and try again."
        : response.status === 500
          ? "Server configuration error. The operator needs to set the HELIUS_RPC_URL."
          : data.error || "Analysis failed. Please try again.";
      throw error;
    }

    return data;
  } catch (error) {
    if (error.name === "AbortError") {
      error.userMessage = "The request timed out. Please try again.";
    } else if (!error.userMessage) {
      error.userMessage = "Could not reach the SolPolice server. Make sure the backend is running.";
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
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
    `Manual Review: ${analysis.manualReview ? analysis.manualReview.title : "No manual review yet"}`,
    `Top Warning: ${analysis.warnings[0] || "No major warning signs detected."}`
  ].join("\n");
}

function renderResults(analysis) {
  resultSection.classList.remove("hidden");
  resultSection.classList.add("is-visible");

  if (analysis.stale) {
    resultSection.classList.add("is-stale");
  } else {
    resultSection.classList.remove("is-stale");
  }

  reportId.textContent = analysis.reportId;
  walletAddress.textContent = analysis.wallet;
  walletBalance.textContent = `${analysis.balanceSol.toFixed(4)} SOL`;
  riskScore.textContent = `${analysis.score} / 100`;
  transactionCount.textContent = String(analysis.transactionCount);
  tokenCount.textContent = String(analysis.tokenCount || 0);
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
  methodologyNote.textContent = analysis.stale
    ? `${analysis.methodology.note} Note: This report is using cached data because the live RPC is rate-limited.`
    : analysis.methodology.note;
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

async function loadServerPanels() {
  try {
    const [reportsRes, watchlistRes] = await Promise.all([
      fetch(`${API_BASE}/reports`),
      fetch(`${API_BASE}/watchlist`)
    ]);

    if (reportsRes.ok) {
      const { reports } = await reportsRes.json();
      renderRecentReports(reports);
    } else {
      recentReportsList.innerHTML = "<li>Could not load reports from server.</li>";
    }

    if (watchlistRes.ok) {
      const { watchlist } = await watchlistRes.json();
      renderWatchlist(watchlist);
    } else {
      watchlistList.innerHTML = "<li>Could not load watchlist from server.</li>";
    }
  } catch {
    recentReportsList.innerHTML = "<li>Server is not reachable.</li>";
    watchlistList.innerHTML = "<li>Server is not reachable.</li>";
  }
}

function renderRecentReports(reports) {
  recentReportsList.innerHTML = "";

  if (!reports || reports.length === 0) {
    recentReportsList.innerHTML = "<li>No reports stored yet.</li>";
    return;
  }

  reports.slice(0, 10).forEach((report) => {
    const item = document.createElement("li");
    const time = new Date(report.createdAt).toLocaleString();
    item.innerHTML = `<strong>${report.wallet.slice(0, 6)}...${report.wallet.slice(-4)}</strong> — Score: ${report.score}/100 (${report.status.label}) <br><span>${time}</span>`;
    recentReportsList.appendChild(item);
  });
}

function renderWatchlist(watchlist) {
  watchlistList.innerHTML = "";

  if (!watchlist || watchlist.length === 0) {
    watchlistList.innerHTML = "<li>No watchlist events yet.</li>";
    return;
  }

  watchlist.slice(0, 10).forEach((entry) => {
    const item = document.createElement("li");
    const time = new Date(entry.createdAt).toLocaleString();
    item.innerHTML = `<strong>${entry.wallet.slice(0, 6)}...${entry.wallet.slice(-4)}</strong> — ${entry.status.label} <br><span>${entry.watched.label} | ${entry.compromised.label} <br>${time}</span>`;
    watchlistList.appendChild(item);
  });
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

async function saveManualReview() {
  const wallet = walletAddress.textContent;
  const label = reviewLabel.value;
  const note = reviewNoteInput.value.trim();

  if (!wallet || wallet === "-") {
    showFeedback("Analyze a wallet first before saving a review.");
    return;
  }

  try {
    const response = await fetch(`${API_BASE}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, label, note })
    });

    const data = await response.json();

    if (!response.ok) {
      showFeedback(data.error || "Failed to save review.");
      return;
    }

    manualReviewStatus.textContent = data.manualReview.title;
    manualReviewStatus.className = "signal-value signal-badge signal-badge-warning";
    manualReviewNote.textContent = data.manualReview.note;
    reviewNoteInput.value = "";
    showFeedback("Manual review saved successfully.");
  } catch {
    showFeedback("Could not reach the server to save the review.");
  }
}

function getWalletProvider() {
  if (window.solflare?.isSolflare) {
    return { provider: window.solflare, name: "Solflare" };
  }
  if (window.phantom?.solana?.isPhantom) {
    return { provider: window.phantom.solana, name: "Phantom" };
  }
  if (window.solana?.isPhantom) {
    return { provider: window.solana, name: "Phantom" };
  }
  return null;
}

function extractPublicKey(provider, resp) {
  const candidates = [
    resp?.publicKey,
    resp?.publicKey?.toString?.(),
    provider?.publicKey,
    provider?.publicKey?.toString?.()
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (typeof candidate === "string" && candidate.length >= 32) return candidate;
    if (typeof candidate?.toString === "function") {
      const str = candidate.toString();
      if (str.length >= 32) return str;
    }
  }

  return null;
}

function initWalletConnection() {
  connectWalletButton.addEventListener("click", handleConnectWallet);
  disconnectWalletButton.addEventListener("click", handleDisconnectWallet);
  tryEagerConnect();
}

async function tryEagerConnect() {
  const wallet = getWalletProvider();
  if (!wallet) return;

  try {
    const resp = await wallet.provider.connect({ onlyIfTrusted: true });
    const publicKey = extractPublicKey(wallet.provider, resp);
    if (publicKey) {
      setConnectedState(publicKey, wallet);
      listenForWalletEvents(wallet.provider);
    }
  } catch {
    // Not trusted yet — user must click Connect manually
  }
}

async function handleConnectWallet() {
  if (connectedWallet) {
    handleDisconnectWallet();
    return;
  }

  const wallet = getWalletProvider();

  if (!wallet) {
    showFeedback("No Solana wallet found. Install Phantom or Solflare to use wallet connect.");
    window.open("https://phantom.app/", "_blank");
    return;
  }

  try {
    connectWalletButton.disabled = true;
    connectWalletButton.innerHTML = `<span class="wallet-icon"></span>Connecting...`;

    const resp = await wallet.provider.connect();
    const publicKey = extractPublicKey(wallet.provider, resp);

    if (!publicKey) {
      showFeedback("Wallet connected but could not read public key. Try again.");
      return;
    }

    setConnectedState(publicKey, wallet);
    listenForWalletEvents(wallet.provider);
    walletInput.value = publicKey;
    showFeedback(`${wallet.name} connected. Click Analyze Wallet to run the report.`);
  } catch (err) {
    if (err.code === 4001) {
      showFeedback("Connection rejected by user.");
    } else {
      showFeedback("Failed to connect wallet. Try again.");
    }
  } finally {
    connectWalletButton.disabled = false;
    updateConnectButtonLabel();
  }
}

async function handleDisconnectWallet() {
  if (!connectedWallet) return;

  try {
    await connectedWallet.provider.disconnect();
  } catch {
    // Disconnect even if the call fails
  }

  clearConnectedState();
  showFeedback("Wallet disconnected.");
}

function setConnectedState(publicKey, wallet) {
  connectedWallet = { publicKey, provider: wallet.provider, name: wallet.name };
  walletInput.value = publicKey;
  walletStatus.classList.remove("hidden");
  walletStatusText.textContent = `${wallet.name}: ${publicKey.slice(0, 4)}...${publicKey.slice(-4)}`;
  walletStatusIcon.className = "wallet-status-dot connected";
  updateConnectButtonLabel();
}

function clearConnectedState() {
  connectedWallet = null;
  walletInput.value = "";
  walletStatus.classList.add("hidden");
  walletStatusText.textContent = "";
  walletStatusIcon.className = "wallet-status-dot";
  updateConnectButtonLabel();
}

function updateConnectButtonLabel() {
  if (connectedWallet) {
    connectWalletButton.innerHTML = `<span class="wallet-icon"></span>Disconnect ${connectedWallet.name}`;
  } else {
    connectWalletButton.innerHTML = `<span class="wallet-icon"></span>Connect Wallet`;
  }
}

function listenForWalletEvents(provider) {
  provider.on("disconnect", () => {
    clearConnectedState();
    showFeedback("Wallet disconnected.");
  });

  provider.on("accountChanged", (publicKey) => {
    if (publicKey) {
      const newKey = publicKey.toString();
      connectedWallet.publicKey = newKey;
      walletInput.value = newKey;
      walletStatusText.textContent = `${connectedWallet.name}: ${newKey.slice(0, 4)}...${newKey.slice(-4)}`;
    } else {
      clearConnectedState();
      showFeedback("Wallet account removed.");
    }
  });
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
