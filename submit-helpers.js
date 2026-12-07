const SUBMIT_TIMEOUT_MS = 2 * 60 * 1000;

function submissionTimeoutError() {
  return new Error(
    "Submission timed out after 2 minutes. Please check your connection, try fewer or smaller photos, and submit again."
  );
}

function withTimeout(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(submissionTimeoutError()), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = SUBMIT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err.name === "AbortError") throw submissionTimeoutError();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function shortBodySnippet(text) {
  const cleaned = String(text || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > 180 ? `${cleaned.slice(0, 177)}…` : cleaned;
}

function parseJsonBody(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (err) {
    return null;
  }
}

function describeNetworkFailure(err) {
  const message = (err && err.message) || "Unknown network error";
  if (/timed out after 2 minutes/i.test(message)) return message;

  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message)) {
    return (
      "Could not reach the server. Check Wi‑Fi or cellular data and try again. " +
      `Browser detail: ${message}`
    );
  }

  return message;
}

function describeHttpFailure(status, result, bodyText) {
  const serverError = result && result.error ? String(result.error) : "";
  const snippet = shortBodySnippet(bodyText);

  if (status === 413) {
    return (
      serverError ||
      "Your photos are too large to upload. Please remove some photos or use smaller ones, then try again."
    );
  }

  if (status === 404) {
    return serverError || "The submit address was not found (404). The site may need to be redeployed.";
  }

  if (status >= 500) {
    return (
      serverError ||
      `The server failed while sending the report (error ${status}).` +
        (snippet ? ` Details: ${snippet}` : " Please try again in a few minutes.")
    );
  }

  if (serverError) return serverError;
  if (snippet) return `Request failed (error ${status}). Details: ${snippet}`;
  return `Request failed (error ${status}).`;
}

// Builds a message safe to show the person filling the form, including the
// specific server or browser detail when we have it.
function describeSubmitFailure({ err, response, bodyText } = {}) {
  if (response) {
    const result = parseJsonBody(bodyText);
    if (!result && bodyText && !response.ok) {
      return describeHttpFailure(response.status, null, bodyText);
    }
    if (!response.ok || (result && result.success === false)) {
      return describeHttpFailure(response.status, result, bodyText);
    }
  }

  if (err) return describeNetworkFailure(err);
  return "Submission failed for an unknown reason. Please try again.";
}

function ensureSubmitErrorBox(form) {
  let box = form.querySelector(".submit-error");
  if (box) return box;

  box = document.createElement("div");
  box.className = "submit-error";
  box.hidden = true;
  box.setAttribute("role", "alert");

  const submitBtn = form.querySelector(".submit-btn");
  if (submitBtn) form.insertBefore(box, submitBtn);
  else form.appendChild(box);
  return box;
}

function clearSubmitError(form) {
  const box = form.querySelector(".submit-error");
  if (!box) return;
  box.hidden = true;
  box.textContent = "";
}

function showSubmitError(form, message) {
  const box = ensureSubmitErrorBox(form);
  box.hidden = false;
  box.textContent = "";

  const title = document.createElement("strong");
  title.textContent = "Submission failed";
  box.appendChild(title);

  const detail = document.createElement("p");
  detail.textContent = message;
  box.appendChild(detail);

  const hint = document.createElement("p");
  hint.className = "submit-error-hint";
  hint.textContent = "You can screenshot this message and send it to IT if it keeps happening.";
  box.appendChild(hint);

  box.scrollIntoView({ behavior: "smooth", block: "center" });
}

window.SubmitHelpers = {
  SUBMIT_TIMEOUT_MS,
  withTimeout,
  fetchWithTimeout,
  describeSubmitFailure,
  clearSubmitError,
  showSubmitError,
};
