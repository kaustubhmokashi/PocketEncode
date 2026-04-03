const { FFmpeg } = window.FFmpegWASM;
const { toBlobURL } = window.FFmpegUtil;

const ffmpeg = new FFmpeg();
const LOCAL_CORE_URL = new URL(
  "./node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.js",
  window.location.href
).href;
const LOCAL_WASM_URL = new URL(
  "./node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.wasm",
  window.location.href
).href;

const fileInput = document.getElementById("fileInput");
const dropzone = document.getElementById("dropzone");
const clearButton = document.getElementById("clearButton");
const toSettingsButton = document.getElementById("toSettingsButton");
const backToUploadButton = document.getElementById("backToUploadButton");
const startConversionButton = document.getElementById("startConversionButton");
const backToSettingsButton = document.getElementById("backToSettingsButton");
const toDownloadsButton = document.getElementById("toDownloadsButton");
const backToConversionButton = document.getElementById("backToConversionButton");
const restartButton = document.getElementById("restartButton");

const stepTabs = Array.from(document.querySelectorAll(".step-tab"));
const stepPanels = Array.from(document.querySelectorAll(".step-panel"));

const uploadCount = document.getElementById("uploadCount");
const uploadList = document.getElementById("uploadList");
const estimateList = document.getElementById("estimateList");
const queueList = document.getElementById("queueList");
const downloadList = document.getElementById("downloadList");

const engineBadge = document.getElementById("engineBadge");
const engineStatus = document.getElementById("engineStatus");
const globalBanner = document.getElementById("globalBanner");
const globalStatus = document.getElementById("globalStatus");
const conversionSummary = document.getElementById("conversionSummary");
const outputSummary = document.getElementById("outputSummary");

const estimatedTotal = document.getElementById("estimatedTotal");
const estimatedSavings = document.getElementById("estimatedSavings");
const resultOriginalTotal = document.getElementById("resultOriginalTotal");
const resultOutputTotal = document.getElementById("resultOutputTotal");
const resultSavedTotal = document.getElementById("resultSavedTotal");

const qualityInput = document.getElementById("quality");
const presetInput = document.getElementById("preset");
const resolutionInput = document.getElementById("resolution");
const fpsInput = document.getElementById("fps");
const audioBitrateInput = document.getElementById("audioBitrate");
const compatibilityInput = document.getElementById("compatibility");
const stripAudioInput = document.getElementById("stripAudio");
const suffixInput = document.getElementById("suffix");

const state = {
  activeItemId: "",
  converting: false,
  currentStep: 1,
  engineLoaded: false,
  enginePromise: null,
  furthestStep: 1,
  queue: [],
  runtimeCoreURL: "",
  runtimeWasmURL: "",
  urls: [],
};

const SUPPORTED_EXTENSIONS = new Set([
  "3gp",
  "avi",
  "flv",
  "m4v",
  "mkv",
  "mov",
  "mp4",
  "mpv",
  "mpeg",
  "mpg",
  "mts",
  "mxf",
  "ts",
  "webm",
  "wmv",
]);

const SETTINGS_INPUTS = [
  qualityInput,
  presetInput,
  resolutionInput,
  fpsInput,
  audioBitrateInput,
  compatibilityInput,
  stripAudioInput,
  suffixInput,
];

window.addEventListener("error", (event) => {
  if (event.message) {
    setEngineStatus("Engine failed");
    setGlobalStatus(`Browser error: ${event.message}`);
  }
});

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
  setEngineStatus("Engine failed");
  setGlobalStatus(`Engine error: ${reason}`);
});

ffmpeg.on("log", ({ message }) => {
  if (state.activeItemId) {
    const activeItem = state.queue.find((entry) => entry.id === state.activeItemId);
    if (activeItem) {
      activeItem.logLines = [...(activeItem.logLines || []), message].slice(-24);
    }
  }

  if (message.includes("Error")) {
    setGlobalStatus(message);
  }
});

ffmpeg.on("progress", ({ progress }) => {
  if (!state.activeItemId) {
    return;
  }

  const item = state.queue.find((entry) => entry.id === state.activeItemId);
  if (!item || item.status !== "converting") {
    return;
  }

  const nextProgress = Math.max(0, Math.min(100, Math.round(progress * 100)));
  setItemState(item, {
    progress: nextProgress,
    stage: "Encoding MP4 output",
    status: "converting",
    statusLabel: "Converting",
  });
});

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }

  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  const digits = value >= 100 || index === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[index]}`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "Unknown duration";
  }

  const totalSeconds = Math.round(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${remainingSeconds}s`;
  }

  if (minutes > 0) {
    return `${minutes}m ${remainingSeconds}s`;
  }

  return `${remainingSeconds}s`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getExtension(fileName) {
  const parts = fileName.split(".");
  return parts.length > 1 ? parts.pop().toLowerCase() : "";
}

function getBaseName(fileName) {
  const lastDot = fileName.lastIndexOf(".");
  return lastDot === -1 ? fileName : fileName.slice(0, lastDot);
}

function isSupported(file) {
  return file.type.startsWith("video/") || SUPPORTED_EXTENSIONS.has(getExtension(file.name));
}

function buildOutputName(fileName) {
  const suffix = suffixInput.value.trim() || "-compressed";
  return `${getBaseName(fileName)}${suffix}.mp4`;
}

function parseAudioBitrate() {
  if (stripAudioInput.checked) {
    return 0;
  }
  return Number.parseInt(audioBitrateInput.value.replace("k", ""), 10) || 128;
}

function getTargetHeight(item) {
  const selectedResolution = resolutionInput.value;
  const sourceHeight = item.metadata?.height || 720;

  if (selectedResolution === "keep") {
    return sourceHeight;
  }

  return Math.min(Number(selectedResolution), sourceHeight);
}

function getTargetWidth(item, targetHeight) {
  const sourceWidth = item.metadata?.width;
  const sourceHeight = item.metadata?.height;

  if (sourceWidth && sourceHeight) {
    return Math.max(2, Math.round((targetHeight * sourceWidth) / sourceHeight / 2) * 2);
  }

  const ratioMap = {
    1080: 1920,
    720: 1280,
    480: 854,
  };

  return ratioMap[targetHeight] || 1280;
}

function getEffectiveFps() {
  return fpsInput.value === "keep" ? 30 : Number(fpsInput.value);
}

function getEstimateRatioFallback() {
  const qualityRatioMap = {
    "20": 0.9,
    "24": 0.68,
    "28": 0.5,
    "32": 0.35,
  };

  let ratio = qualityRatioMap[qualityInput.value] || 0.68;

  if (resolutionInput.value === "1080") {
    ratio *= 0.92;
  } else if (resolutionInput.value === "720") {
    ratio *= 0.74;
  } else if (resolutionInput.value === "480") {
    ratio *= 0.56;
  }

  if (fpsInput.value === "24") {
    ratio *= 0.88;
  }

  if (stripAudioInput.checked) {
    ratio *= 0.9;
  }

  if (compatibilityInput.value === "high") {
    ratio *= 1.06;
  } else if (compatibilityInput.value === "small") {
    ratio *= 0.94;
  }

  if (presetInput.value === "veryfast") {
    ratio *= 1.04;
  } else if (presetInput.value === "slow") {
    ratio *= 0.97;
  }

  return Math.min(0.98, Math.max(0.2, ratio));
}

function estimateOutputSize(item) {
  const duration = item.metadata?.duration;
  if (!Number.isFinite(duration) || duration <= 0) {
    return Math.round(item.file.size * getEstimateRatioFallback());
  }

  const qualityFactorMap = {
    "20": 0.1,
    "24": 0.075,
    "28": 0.052,
    "32": 0.034,
  };
  const presetFactorMap = {
    veryfast: 1.08,
    faster: 1.04,
    medium: 1,
    slow: 0.95,
  };
  const compatibilityFactorMap = {
    balanced: 1,
    high: 1.08,
    small: 0.92,
  };

  const targetHeight = getTargetHeight(item);
  const targetWidth = getTargetWidth(item, targetHeight);
  const fps = getEffectiveFps();
  const bitsPerPixel = qualityFactorMap[qualityInput.value] || 0.075;

  let videoKbps = (targetWidth * targetHeight * fps * bitsPerPixel) / 1000;
  videoKbps *= presetFactorMap[presetInput.value] || 1;
  videoKbps *= compatibilityFactorMap[compatibilityInput.value] || 1;
  videoKbps = Math.max(320, videoKbps);

  const audioKbps = parseAudioBitrate();
  const estimatedBytes = ((videoKbps + audioKbps) * 1000 * duration) / 8;
  return Math.round(estimatedBytes);
}

function getCompatibilityArgs() {
  const selection = compatibilityInput.value;
  if (selection === "high") {
    return ["-profile:v", "high", "-pix_fmt", "yuv420p"];
  }
  if (selection === "small") {
    return ["-profile:v", "main", "-movflags", "+faststart"];
  }
  return ["-profile:v", "main", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
}

function getScaleArgs(item) {
  const targetHeight = getTargetHeight(item);
  const sourceHeight = item.metadata?.height;
  if (!sourceHeight || resolutionInput.value === "keep" || targetHeight >= sourceHeight) {
    return [];
  }

  return ["-vf", `scale=-2:${targetHeight}:force_original_aspect_ratio=decrease`];
}

function buildPreferredCommand(item, inputName, outputName) {
  const command = ["-i", inputName];
  const scaleArgs = getScaleArgs(item);

  if (scaleArgs.length > 0) {
    command.push(...scaleArgs);
  }

  if (fpsInput.value !== "keep") {
    command.push("-r", fpsInput.value);
  }

  command.push("-c:v", "libx264");
  command.push("-crf", qualityInput.value);
  command.push("-preset", presetInput.value);
  command.push(...getCompatibilityArgs());

  if (stripAudioInput.checked) {
    command.push("-an");
  } else {
    command.push("-c:a", "aac", "-b:a", audioBitrateInput.value);
  }

  command.push(outputName);
  return command;
}

function buildFallbackCommand(item, inputName, outputName) {
  const command = ["-i", inputName];
  const scaleArgs = getScaleArgs(item);

  if (scaleArgs.length > 0) {
    command.push(...scaleArgs);
  }

  if (fpsInput.value !== "keep") {
    command.push("-r", fpsInput.value);
  }

  const qScaleMap = {
    "20": "3",
    "24": "5",
    "28": "7",
    "32": "9",
  };

  command.push("-c:v", "mpeg4");
  command.push("-q:v", qScaleMap[qualityInput.value] || "5");
  command.push("-pix_fmt", "yuv420p");
  command.push("-movflags", "+faststart");

  if (stripAudioInput.checked) {
    command.push("-an");
  } else {
    command.push("-c:a", "aac", "-b:a", audioBitrateInput.value);
  }

  command.push(outputName);
  return command;
}

function getFailureDetails(item) {
  const lines = (item.logLines || [])
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !line.startsWith("ffmpeg version"));

  return lines.slice(-6).join(" | ");
}

function setGlobalStatus(message) {
  globalStatus.textContent = message;
  globalBanner.textContent = message;
}

function setEngineStatus(message, loaded = false) {
  engineStatus.textContent = message;
  engineBadge.textContent = loaded ? "Local engine ready" : message;
}

async function loadLocalBlobURL(url, mimeType, label) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`${label} could not be loaded (${response.status})`);
  }
  return toBlobURL(url, mimeType);
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      reject(new Error(message));
    }, ms);

    promise
      .then((value) => {
        window.clearTimeout(timeoutId);
        resolve(value);
      })
      .catch((error) => {
        window.clearTimeout(timeoutId);
        reject(error);
      });
  });
}

function setStep(step) {
  state.currentStep = step;

  stepPanels.forEach((panel) => {
    const panelStep = Number(panel.dataset.stepPanel);
    panel.hidden = panelStep !== step;
  });

  stepTabs.forEach((button) => {
    const buttonStep = Number(button.dataset.stepTarget);
    const locked = !isStepAvailable(buttonStep);
    button.disabled = locked;
    button.classList.toggle("is-active", buttonStep === step);
    button.classList.toggle("is-locked", locked);
  });
}

function isStepAvailable(step) {
  if (step === 1) {
    return true;
  }
  if (step === 2) {
    return state.queue.length > 0;
  }
  if (step === 3) {
    return state.furthestStep >= 3;
  }
  if (step === 4) {
    return state.furthestStep >= 4;
  }
  return false;
}

function setItemState(item, updates) {
  Object.assign(item, updates);
  renderAll();
}

function getTotals() {
  const original = state.queue.reduce((sum, item) => sum + item.file.size, 0);
  const estimated = state.queue.reduce(
    (sum, item) => sum + (item.estimatedSize || Math.round(item.file.size * getEstimateRatioFallback())),
    0
  );
  const output = state.queue.reduce((sum, item) => sum + (item.outputSize || 0), 0);
  return { original, estimated, output };
}

function getCompletedItems() {
  return state.queue.filter((item) => item.status === "complete");
}

function updateControlsState() {
  const hasFiles = state.queue.length > 0;
  const hasCompleted = getCompletedItems().length > 0;

  toSettingsButton.disabled = !hasFiles;
  startConversionButton.disabled = !hasFiles || state.converting;
  clearButton.disabled = state.converting || !hasFiles;
  backToSettingsButton.disabled = state.converting;
  toDownloadsButton.disabled = !hasCompleted;
  restartButton.disabled = state.converting;
}

function renderUploadStep() {
  uploadCount.textContent =
    state.queue.length === 0 ? "No files added yet." : `${state.queue.length} file(s) ready for settings.`;

  if (state.queue.length === 0) {
    uploadList.innerHTML = `<div class="empty-card">Add your video files to begin the guided workflow.</div>`;
    return;
  }

  uploadList.innerHTML = state.queue
    .map((item) => {
      const details = [
        formatBytes(item.file.size),
        item.metadata?.duration ? formatDuration(item.metadata.duration) : "Reading metadata",
        item.metadata?.width && item.metadata?.height
          ? `${item.metadata.width}x${item.metadata.height}`
          : "Resolution pending",
      ];

      return `
        <article class="file-card">
          <div class="file-card-head">
            <div>
              <div class="file-title">${escapeHtml(item.file.name)}</div>
              <div class="meta-row">
                ${details.map((detail) => `<span>${escapeHtml(detail)}</span>`).join("")}
              </div>
            </div>
            <span class="badge ${item.metadata ? "is-dark" : "is-muted"}">
              ${item.metadata ? "Ready" : "Scanning"}
            </span>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderSettingsStep() {
  const { original, estimated } = getTotals();
  const savings = original > 0 ? Math.max(0, Math.round((1 - estimated / original) * 100)) : 0;

  estimatedTotal.textContent = formatBytes(estimated);
  estimatedSavings.textContent = `${savings}%`;

  if (state.queue.length === 0) {
    estimateList.innerHTML = `<div class="empty-card">Upload files first to see estimated MP4 sizes.</div>`;
    return;
  }

  estimateList.innerHTML = state.queue
    .map((item) => {
      const estimate = item.estimatedSize || Math.round(item.file.size * getEstimateRatioFallback());
      const perFileSavings =
        item.file.size > 0 ? Math.max(0, Math.round((1 - estimate / item.file.size) * 100)) : 0;

      return `
        <article class="file-card">
          <div class="file-card-head">
            <div>
              <div class="file-title">${escapeHtml(item.outputName)}</div>
              <div class="meta-row">
                <span>Original ${formatBytes(item.file.size)}</span>
                <span>Estimated ${formatBytes(estimate)}</span>
                <span>${perFileSavings}% smaller</span>
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderConversionStep() {
  if (state.queue.length === 0) {
    queueList.innerHTML = `<div class="empty-card">Start with Step 1 to create a conversion queue.</div>`;
    conversionSummary.textContent = "Waiting to begin conversion.";
    return;
  }

  const completeCount = state.queue.filter((item) => item.status === "complete").length;
  const errorCount = state.queue.filter((item) => item.status === "error").length;
  const inProgressCount = state.queue.filter(
    (item) => item.status === "loading" || item.status === "converting"
  ).length;

  conversionSummary.textContent = `${state.queue.length} file(s) in queue. ${completeCount} complete, ${inProgressCount} in progress, ${errorCount} failed.`;

  queueList.innerHTML = state.queue
    .map((item) => {
      const badgeClass =
        item.status === "complete"
          ? "is-dark"
          : item.status === "error"
            ? "is-error"
            : item.status === "queued"
              ? "is-muted"
              : "";

      return `
        <article class="file-card">
          <div class="file-card-head">
            <div>
              <div class="file-title">${escapeHtml(item.file.name)}</div>
              <div class="meta-row">
                <span>${formatBytes(item.file.size)}</span>
                <span>${escapeHtml(item.outputName)}</span>
              </div>
            </div>
            <span class="badge ${badgeClass}">${escapeHtml(item.statusLabel)}</span>
          </div>

          <div class="progress-group">
            <div class="progress-head">
              <span>${escapeHtml(item.stage)}</span>
              <strong>${item.progress}%</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width: ${item.progress}%"></div>
            </div>
          </div>

          ${
            item.error
              ? `<div class="error-copy">${escapeHtml(item.error)}</div>`
              : ""
          }
        </article>
      `;
    })
    .join("");
}

function renderDownloadStep() {
  const completedItems = getCompletedItems();
  const { original, output } = getTotals();
  const savedPercent = original > 0 ? Math.max(0, Math.round((1 - output / original) * 100)) : 0;

  resultOriginalTotal.textContent = formatBytes(original);
  resultOutputTotal.textContent = formatBytes(output);
  resultSavedTotal.textContent = `${savedPercent}%`;

  if (completedItems.length === 0) {
    outputSummary.textContent = "No converted files are ready yet.";
    downloadList.innerHTML = `<div class="empty-card">Run Step 3 to generate downloadable MP4 files.</div>`;
    return;
  }

  outputSummary.textContent = `${completedItems.length} MP4 file(s) are ready to download.`;

  downloadList.innerHTML = completedItems
    .map((item) => {
      const saved = item.outputSize
        ? Math.max(0, Math.round((1 - item.outputSize / item.file.size) * 100))
        : 0;

      return `
        <article class="file-card">
          <div class="file-card-head">
            <div>
              <div class="file-title">${escapeHtml(item.outputName)}</div>
              <div class="meta-row">
                <span>Original ${formatBytes(item.file.size)}</span>
                <span>MP4 ${formatBytes(item.outputSize || 0)}</span>
                <span>${saved}% saved</span>
              </div>
            </div>
            <a class="download-link" href="${item.downloadUrl}" download="${escapeHtml(item.outputName)}">
              Download
            </a>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderAll() {
  updateControlsState();
  renderUploadStep();
  renderSettingsStep();
  renderConversionStep();
  renderDownloadStep();
  setStep(state.currentStep);
}

function refreshDerivedState() {
  state.queue.forEach((item) => {
    if (item.status !== "complete") {
      item.outputName = buildOutputName(item.file.name);
    }
    item.estimatedSize = estimateOutputSize(item);
  });
  renderAll();
}

async function loadMetadataForItem(item) {
  const objectUrl = URL.createObjectURL(item.file);
  const video = document.createElement("video");
  video.preload = "metadata";

  try {
    const metadata = await new Promise((resolve) => {
      const cleanup = () => {
        URL.revokeObjectURL(objectUrl);
        video.removeAttribute("src");
        video.load();
      };

      video.onloadedmetadata = () => {
        resolve({
          duration: Number.isFinite(video.duration) ? video.duration : null,
          height: video.videoHeight || null,
          width: video.videoWidth || null,
        });
        cleanup();
      };

      video.onerror = () => {
        resolve(null);
        cleanup();
      };

      video.src = objectUrl;
    });

    if (metadata) {
      item.metadata = metadata;
      item.estimatedSize = estimateOutputSize(item);
      renderAll();
    }
  } catch {
    URL.revokeObjectURL(objectUrl);
  }
}

function queueFiles(fileList) {
  const incomingFiles = Array.from(fileList).filter(isSupported);
  if (incomingFiles.length === 0) {
    setGlobalStatus("No supported video files were selected.");
    return;
  }

  const items = incomingFiles.map((file, index) => ({
    downloadUrl: "",
    error: "",
    estimatedSize: 0,
    file,
    id: `${Date.now()}-${index}-${Math.random().toString(16).slice(2)}`,
    metadata: null,
    outputName: buildOutputName(file.name),
    outputSize: 0,
    progress: 0,
    stage: "Waiting to start",
    status: "queued",
    statusLabel: "Queued",
  }));

  state.queue.push(...items);
  state.furthestStep = Math.max(state.furthestStep, 2);
  setGlobalStatus(`${incomingFiles.length} file(s) added. Move to settings when ready.`);
  refreshDerivedState();

  items.forEach((item) => {
    loadMetadataForItem(item);
  });
}

function clearQueue() {
  if (state.converting) {
    return;
  }

  state.urls.forEach((url) => URL.revokeObjectURL(url));
  state.urls = [];
  state.queue = [];
  state.furthestStep = 1;
  state.currentStep = 1;
  fileInput.value = "";
  setGlobalStatus("Queue cleared. Add files to begin again.");
  renderAll();
}

function restartWorkflow() {
  clearQueue();
  SETTINGS_INPUTS.forEach((input) => {
    if (input.type === "checkbox") {
      input.checked = false;
    }
  });
  qualityInput.value = "24";
  presetInput.value = "medium";
  resolutionInput.value = "keep";
  fpsInput.value = "keep";
  audioBitrateInput.value = "128k";
  compatibilityInput.value = "balanced";
  suffixInput.value = "-compressed";
  renderAll();
}

async function readFileWithProgress(file, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    reader.onload = () => resolve(new Uint8Array(reader.result));
    reader.readAsArrayBuffer(file);
  });
}

function ensureEngineLoaded() {
  if (state.engineLoaded) {
    return Promise.resolve();
  }

  if (state.enginePromise) {
    return state.enginePromise;
  }

  setEngineStatus("Preparing local engine");
  setGlobalStatus("Preparing the bundled FFmpeg engine locally.");

  state.enginePromise = withTimeout(
    Promise.all([
    state.runtimeCoreURL
      ? Promise.resolve(state.runtimeCoreURL)
      : loadLocalBlobURL(LOCAL_CORE_URL, "text/javascript", "FFmpeg core script"),
    state.runtimeWasmURL
      ? Promise.resolve(state.runtimeWasmURL)
      : loadLocalBlobURL(LOCAL_WASM_URL, "application/wasm", "FFmpeg WASM file"),
    ])
      .then(([coreBlobURL, wasmBlobURL]) => {
        state.runtimeCoreURL = coreBlobURL;
        state.runtimeWasmURL = wasmBlobURL;
        return ffmpeg.load({
          coreURL: state.runtimeCoreURL,
          wasmURL: state.runtimeWasmURL,
        });
      }),
    15000,
    "Local FFmpeg is taking too long to start. Hard refresh the page and try again."
  )
    .then(() => {
      state.engineLoaded = true;
      setEngineStatus("Ready", true);
      setGlobalStatus("Local FFmpeg engine is ready.");
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : "Failed to load local FFmpeg.";
      setEngineStatus("Engine failed");
      setGlobalStatus(message);
      throw error;
    })
    .finally(() => {
      state.enginePromise = null;
      renderAll();
    });

  return state.enginePromise;
}

async function convertItem(item) {
  const inputExtension = getExtension(item.file.name) || "video";
  const inputName = `input-${item.id}.${inputExtension}`;
  const outputName = item.outputName;

  setItemState(item, {
    error: "",
    progress: 0,
    stage: "Reading file from disk",
    status: "loading",
    statusLabel: "Loading",
  });

  const fileData = await readFileWithProgress(item.file, (progress) => {
    setItemState(item, {
      progress,
      stage: "Preparing file for conversion",
      status: "loading",
      statusLabel: "Loading",
    });
  });

  await ffmpeg.writeFile(inputName, fileData);

  state.activeItemId = item.id;
  item.logLines = [];
  setItemState(item, {
    progress: 0,
    stage: "Encoding MP4 output",
    status: "converting",
    statusLabel: "Converting",
  });

  let exitCode = await ffmpeg.exec(buildPreferredCommand(item, inputName, outputName));
  if (exitCode !== 0) {
    setItemState(item, {
      stage: "Retrying with fallback MP4 settings",
      status: "converting",
      statusLabel: "Retrying",
    });

    exitCode = await ffmpeg.exec(buildFallbackCommand(item, inputName, outputName));
  }

  if (exitCode !== 0) {
    const details = getFailureDetails(item);
    throw new Error(
      details ? `FFmpeg failed: ${details}` : `FFmpeg exited with code ${exitCode}`
    );
  }

  const data = await ffmpeg.readFile(outputName);
  const blob = new Blob([data.buffer], { type: "video/mp4" });
  const downloadUrl = URL.createObjectURL(blob);

  state.urls.push(downloadUrl);
  setItemState(item, {
    downloadUrl,
    outputSize: blob.size,
    progress: 100,
    stage: "Ready to download",
    status: "complete",
    statusLabel: "Complete",
  });

  await ffmpeg.deleteFile(inputName);
  await ffmpeg.deleteFile(outputName);
  state.activeItemId = "";
}

async function processQueue() {
  if (state.converting || state.queue.length === 0) {
    return;
  }

  state.converting = true;
  state.furthestStep = Math.max(state.furthestStep, 3);
  state.currentStep = 3;
  renderAll();

  try {
    await ensureEngineLoaded();

    for (const item of state.queue) {
      if (item.status === "complete") {
        continue;
      }

      setGlobalStatus(`Converting ${item.file.name} to MP4...`);

      try {
        await convertItem(item);
      } catch (error) {
        state.activeItemId = "";
        setItemState(item, {
          error: error instanceof Error ? error.message : "Unknown conversion error",
          stage: "Conversion failed",
          status: "error",
          statusLabel: "Failed",
        });
      }
    }

    const completedItems = getCompletedItems();
    if (completedItems.length > 0) {
      state.furthestStep = 4;
      state.currentStep = 4;
      setGlobalStatus("Conversion finished. Your MP4 files are ready to download.");
    } else {
      setGlobalStatus("Conversion finished with no successful outputs.");
    }
  } catch (error) {
    setGlobalStatus(error instanceof Error ? error.message : "Conversion failed to start.");
  } finally {
    state.converting = false;
    renderAll();
  }
}

stepTabs.forEach((button) => {
  button.addEventListener("click", () => {
    const targetStep = Number(button.dataset.stepTarget);
    if (isStepAvailable(targetStep)) {
      setStep(targetStep);
    }
  });
});

fileInput.addEventListener("change", (event) => {
  queueFiles(event.target.files);
});

["dragenter", "dragover"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.add("is-active");
  });
});

["dragleave", "drop"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    if (eventName === "drop" && event.dataTransfer?.files?.length) {
      queueFiles(event.dataTransfer.files);
    }
    dropzone.classList.remove("is-active");
  });
});

clearButton.addEventListener("click", () => {
  clearQueue();
});

toSettingsButton.addEventListener("click", () => {
  if (state.queue.length > 0) {
    setStep(2);
  }
});

backToUploadButton.addEventListener("click", () => {
  setStep(1);
});

startConversionButton.addEventListener("click", () => {
  processQueue();
});

backToSettingsButton.addEventListener("click", () => {
  if (!state.converting) {
    setStep(2);
  }
});

toDownloadsButton.addEventListener("click", () => {
  if (getCompletedItems().length > 0) {
    setStep(4);
  }
});

backToConversionButton.addEventListener("click", () => {
  setStep(3);
});

restartButton.addEventListener("click", () => {
  restartWorkflow();
});

SETTINGS_INPUTS.forEach((input) => {
  const eventName = input.type === "text" ? "input" : "change";
  input.addEventListener(eventName, () => {
    refreshDerivedState();
  });
});

renderAll();
ensureEngineLoaded();
