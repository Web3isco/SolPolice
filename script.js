const API_BASE_URL = window.location.origin;
const ANALYZE_API_URL = `${API_BASE_URL}/analyze`;
const REPORTS_API_URL = `${API_BASE_URL}/reports`;
const WATCHLIST_API_URL = `${API_BASE_URL}/watchlist`;
const REVIEW_API_URL = `${API_BASE_URL}/review`;
const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]+$/;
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
let currentAnalyzedWallet = "";

loadThemePreference();
loadHistoryPanels();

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
    await loadHistoryPanels();
    showFeedback(analysis.stale ? "Analysis complete. Cached report used because live RPC is rate-limited." : "Analysis complete.");
    requestAnimationFrame(() => {
      resultSection.scrollIntoView({ behavior: "auto", block: "start" });
      window.location.hash = "resultSection";
    });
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

async function analyzeWallet(wallet) {
  const response = await fetch(ANALYZE_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ wallet })
  });

  const payload = await response.json();

  if (!response.ok) {
    const error = new Error(payload.error || "Wallet analysis failed.");
    error.userMessage = payload.error || "Wallet analysis failed.";
    throw error;
  }

  return payload;
}

async function fetchJson(url) {
  const response = await fetch(url);
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "Request failed.");
  }

  return payload;
}

function isInvalidAddressError(error) {
  const message = String(error?.message || "").toLowerCase();
  return message.includes("invalid") || message.includes("base58");
}

function renderResults(analysis) {
  resultSection.classList.remove("hidden");
  resultSection.classList.add("is-visible");
  currentAnalyzedWallet = analysis.wallet;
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
  manualReviewStatus.className = `signal-value signal-badge ${toManualReviewBadgeClass(analysis.manualReview.label)}`;
  manualReviewNote.textContent = analysis.manualReview.note;
  reviewLabel.value = analysis.manualReview.label === "unreviewed" ? "under_review" : analysis.manualReview.label;
  reviewNoteInput.value = analysis.manualReview.label === "unreviewed" ? "" : (analysis.manualReview.note || "");
  watchedStatus.textContent = analysis.watched.label;
  watchedStatus.className = `signal-value signal-badge ${toSignalBadgeClass(analysis.watched.level)}`;
  watchedNote.textContent = analysis.watched.note;
  compromisedStatus.textContent = analysis.compromised.label;
  compromisedStatus.className = `signal-value signal-badge ${toSignalBadgeClass(analysis.compromised.level)}`;
  compromisedNote.textContent = analysis.compromised.note;
  latestReportText = analysis.shareReport.summaryText;
  reportHeadline.textContent = analysis.summary.headline;
  methodologyNote.textContent = analysis.methodology.note;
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
    const txTime = tx.blockTime
      ? new Date(tx.blockTime * 1000).toLocaleString()
      : "Time unavailable";
    const txStatus = tx.status || "Unknown";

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
      <span>${txStatus} • ${txTime}</span>
    `;

    transactionsList.appendChild(item);
  });
}

async function loadHistoryPanels() {
  try {
    const [reportsData, watchlistData] = await Promise.all([
      fetchJson(REPORTS_API_URL),
      fetchJson(WATCHLIST_API_URL)
    ]);

    renderRecentReports(reportsData.reports || []);
    renderWatchlist(watchlistData.watchlist || []);
  } catch (error) {
    console.error("Failed to load SolPolice history panels:", error);
  }
}

function renderRecentReports(reports) {
  recentReportsList.innerHTML = "";

  if (!reports.length) {
    const item = document.createElement("li");
    item.textContent = "No reports stored yet.";
    recentReportsList.appendChild(item);
    return;
  }

  reports.slice(0, 5).forEach((report) => {
    const item = document.createElement("li");
    const createdAt = new Date(report.createdAt).toLocaleString();
    item.innerHTML = `<strong>${report.reportId}</strong><br><span>${report.wallet.slice(0, 8)}...${report.wallet.slice(-8)} • ${report.score}/100 • ${report.status.label}</span><br><span>${createdAt}</span>`;
    recentReportsList.appendChild(item);
  });
}

function renderWatchlist(entries) {
  watchlistList.innerHTML = "";

  if (!entries.length) {
    const item = document.createElement("li");
    item.textContent = "No watchlist events yet.";
    watchlistList.appendChild(item);
    return;
  }

  entries.slice(0, 5).forEach((entry) => {
    const item = document.createElement("li");
    const createdAt = new Date(entry.createdAt).toLocaleString();
    item.innerHTML = `<strong>${entry.wallet.slice(0, 8)}...${entry.wallet.slice(-8)}</strong><br><span>${entry.watched.label} • ${entry.compromised.label}</span><br><span>${createdAt}</span>`;
    watchlistList.appendChild(item);
  });
}

function formatStatusLabel(label) {
  if (label === "Safe") {
    return "✅ Safe";
  }

  if (label === "Risky") {
    return "⚠️ Risky";
  }

  return "🚨 High Risk";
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

function toManualReviewBadgeClass(label) {
  if (label === "trusted") {
    return "signal-badge-safe";
  }

  if (label === "under_review") {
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
  if (!currentAnalyzedWallet) {
    showFeedback("Analyze a wallet first before saving a manual review.");
    return;
  }

  try {
    const response = await fetch(REVIEW_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        wallet: currentAnalyzedWallet,
        label: reviewLabel.value,
        note: reviewNoteInput.value.trim()
      })
    });

    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "Failed to save manual review.");
    }

    manualReviewStatus.textContent = payload.manualReview.title;
    manualReviewStatus.className = `signal-value signal-badge ${toManualReviewBadgeClass(payload.manualReview.label)}`;
    manualReviewNote.textContent = payload.manualReview.note;
    await loadHistoryPanels();
    showFeedback("Manual review saved.");
  } catch (error) {
    showFeedback(error.message || "Failed to save manual review.");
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
