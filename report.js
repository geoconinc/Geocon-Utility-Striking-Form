// Shared behaviour for the injury and offensive behavior forms. The utility
// strike form is unchanged and still uses script.js.
//
// Forms drive this script through markup:
//   - a hidden `reportType` input selects the server-side report definition
//   - `data-show-when="name:value"` reveals a field only while that option is picked
//   - a `?draft=` id in the URL prefills the form from a saved submission
//   - `data-required-on-draft` makes a field mandatory only for whoever is
//     completing a saved submission, not for whoever started it

// Long enough to read the confirmation, short enough not to feel stuck.
const RETURN_TO_MENU_DELAY_MS = 4000;

document.addEventListener("DOMContentLoaded", () => {
  const form = document.querySelector("form[data-report]");
  if (!form) return;

  const {
    SUBMIT_TIMEOUT_MS,
    withTimeout,
    fetchWithTimeout,
    describeSubmitFailure,
    clearSubmitError,
    showSubmitError,
  } = SubmitHelpers;

  const submitBtn = form.querySelector(".submit-btn");
  const successOverlay = document.getElementById("successOverlay");

  initConditionals(form);
  const getPhotos = initPhotoUpload(form);
  initDraftPrefill(form);

  form.addEventListener("submit", (event) => {
    event.preventDefault();

    const firstInvalid = findFirstInvalidField(form);
    if (firstInvalid) {
      firstInvalid.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    clearSubmitError(form);
    submitWithPhotos(getPhotos());
  });

  async function submitWithPhotos(selected) {
    const uploadArea = form.querySelector("#uploadArea");
    const deadline = Date.now() + SUBMIT_TIMEOUT_MS;
    let photos = selected;

    if (uploadArea) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Submitting…";
      try {
        photos = await withTimeout(PhotoLimits.preparePhotosForUpload(selected), deadline - Date.now());
      } catch (err) {
        if (err.message && err.message.includes("timed out")) {
          showSubmitError(form, describeSubmitFailure({ err }));
        } else {
          PhotoLimits.setPhotoSizeError(uploadArea, err.message);
          uploadArea.closest(".field").scrollIntoView({ behavior: "smooth", block: "center" });
        }
        submitBtn.disabled = false;
        submitBtn.textContent = "Submit";
        return;
      }
    }

    submitReport(gatherFormData(form, photos), deadline);
  }

  const revalidate = (event) => {
    const wrapper = event.target.closest(".field");
    if (wrapper && wrapper.classList.contains("invalid")) validateField(event.target);
  };
  form.addEventListener("input", revalidate);
  form.addEventListener("change", revalidate);

  async function submitReport(formData, deadline = Date.now() + SUBMIT_TIMEOUT_MS) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Submitting…";

    let response;
    let bodyText = "";
    try {
      // netlify.toml rewrites this to the function in production, and server.js
      // serves it directly in local development, so one URL works in both.
      response = await fetchWithTimeout(
        "/api/submit-report",
        { method: "POST", body: formData },
        deadline - Date.now()
      );
      bodyText = await response.text();

      let result = {};
      try {
        result = bodyText ? JSON.parse(bodyText) : {};
      } catch (err) {
        console.error("Server response was not JSON. Status:", response.status, "Body:", bodyText);
        throw new Error(describeSubmitFailure({ response, bodyText }));
      }

      if (!response.ok || !result.success) {
        throw new Error(describeSubmitFailure({ response, bodyText }));
      }

      clearSubmitError(form);
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit";
      // The saved copy is consumed once the report sends, so going back in the
      // browser afterwards shouldn't try to load it again.
      clearDraftParam();
      successOverlay.classList.add("visible");
      // Back to the menu, so the next person starts from the right place
      // instead of a filled-in form they might resubmit.
      setTimeout(() => window.location.assign("index.html"), RETURN_TO_MENU_DELAY_MS);
    } catch (err) {
      showSubmitError(form, describeSubmitFailure({ err, response, bodyText }));
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit";
    }
  }
});

// A manager arriving from the link in their email carries the id of the report
// the employee already filled in, so the form loads their answers rather than
// asking for them a second time. Their photos stay server side and are
// re-attached when the completed report is sent.
async function initDraftPrefill(form) {
  const draftId = new URLSearchParams(window.location.search).get("draft");
  if (!draftId) return;

  const banner = document.getElementById("draftBanner");
  renderDraftBanner(banner, "loading", "Loading the employee's answers…");

  try {
    const res = await fetch(`/api/draft?id=${encodeURIComponent(draftId)}`);
    const result = await res.json().catch(() => ({}));
    if (!res.ok || !result.success) {
      throw new Error(result.error || "This report could not be loaded.");
    }

    applyDraft(form, result.data);
    form.querySelector('[name="draftId"]').value = draftId;

    // Signing off is what sends the report on, so it can't be skipped by the
    // person completing it — though it stays optional for the employee filing.
    for (const field of form.querySelectorAll("[data-required-on-draft]")) {
      field.classList.add("required");
    }

    renderDraftBanner(banner, "loaded", describeDraft(result), {
      href: "#investigationSection",
      label: "Go to the Supervisor / Investigation section",
    });
  } catch (err) {
    renderDraftBanner(banner, "warning", `${err.message} Please fill the form in manually.`);
  }
}

function describeDraft({ data, photoCount }) {
  const employee = data.injuredEmployee || "an employee";
  const photos = photoCount
    ? ` The ${photoCount} photo${photoCount === 1 ? "" : "s"} from the original report will be included automatically.`
    : "";

  return (
    `This report was filed for ${employee} and their answers are already filled in below. ` +
    `Review them, then complete the Supervisor / Investigation section.${photos}`
  );
}

function applyDraft(form, values) {
  for (const [name, value] of Object.entries(values)) {
    if (!value) continue;

    for (const element of form.querySelectorAll(`[name="${CSS.escape(name)}"]`)) {
      if (element.type === "file") continue;
      if (element.type === "radio" || element.type === "checkbox") element.checked = element.value === value;
      else element.value = value;
    }
  }

  // Reveals any conditional field whose trigger was just answered.
  form.dispatchEvent(new Event("change", { bubbles: true }));
}

// Values are inserted as text rather than markup, so a name typed into the
// original report can't run as HTML here.
function renderDraftBanner(banner, tone, message, link) {
  if (!banner) return;

  banner.hidden = false;
  banner.className = `draft-banner ${tone}`;
  banner.textContent = "";

  const paragraph = document.createElement("p");
  paragraph.textContent = message;
  banner.appendChild(paragraph);

  if (!link) return;

  const anchor = document.createElement("a");
  anchor.href = link.href;
  anchor.textContent = link.label;
  banner.appendChild(anchor);
}

function clearDraftParam() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("draft")) return;

  url.searchParams.delete("draft");
  window.history.replaceState({}, "", url);
}

function initConditionals(form) {
  const conditionals = Array.from(form.querySelectorAll("[data-show-when]"));
  if (conditionals.length === 0) return;

  const update = () => {
    for (const element of conditionals) {
      const [name, value] = element.dataset.showWhen.split(":");
      const trigger = form.querySelector(`input[name="${name}"][value="${value}"]`);
      element.style.display = trigger && trigger.checked ? "block" : "none";
    }
  };

  form.addEventListener("change", update);
  update();
}

function initPhotoUpload(form) {
  const uploadArea = form.querySelector("#uploadArea");
  if (!uploadArea) return () => [];

  const photoInput = form.querySelector("#photoUpload");
  const photoPreview = form.querySelector("#photoPreview");
  const photos = [];

  const addFiles = (fileList) => {
    const { accepted, message } = PhotoLimits.takePhotosWithinLimit(fileList);
    PhotoLimits.setPhotoSizeError(uploadArea, message);

    for (const file of accepted) {
      photos.push(file);
      photoPreview.appendChild(createThumbnail(file, photos));
    }
  };

  uploadArea.addEventListener("dragover", (event) => {
    event.preventDefault();
    uploadArea.classList.add("dragover");
  });
  uploadArea.addEventListener("dragleave", () => uploadArea.classList.remove("dragover"));
  uploadArea.addEventListener("drop", (event) => {
    event.preventDefault();
    uploadArea.classList.remove("dragover");
    addFiles(event.dataTransfer.files);
  });

  photoInput.addEventListener("change", () => {
    addFiles(photoInput.files);
    photoInput.value = "";
  });

  return () => photos;
}

function createThumbnail(file, photos) {
  const objectUrl = URL.createObjectURL(file);
  const thumb = document.createElement("div");
  thumb.className = "photo-thumb";
  thumb.innerHTML =
    `<img src="${objectUrl}" alt="Photo">` +
    `<button type="button" class="remove-photo" title="Remove">&times;</button>`;

  thumb.querySelector(".remove-photo").addEventListener("click", () => {
    const index = photos.indexOf(file);
    if (index !== -1) photos.splice(index, 1);
    URL.revokeObjectURL(objectUrl);
    thumb.remove();
  });

  return thumb;
}

function findFirstInvalidField(form) {
  let firstInvalid = null;

  for (const wrapper of form.querySelectorAll(".field.required")) {
    const target =
      wrapper.querySelector('input[type="radio"], input[type="checkbox"]') ||
      wrapper.querySelector("input, textarea, select");
    if (!target) continue;
    if (!validateField(target) && !firstInvalid) firstInvalid = wrapper;
  }

  return firstInvalid;
}

function validateField(field) {
  const wrapper = field.closest(".field");
  if (!wrapper || !wrapper.classList.contains("required")) return true;
  // A hidden conditional field can't be required.
  if (wrapper.offsetParent === null) return true;

  let valid;
  let message = "This field is required.";

  if (field.type === "radio") {
    valid = !!wrapper.querySelector('input[type="radio"]:checked');
  } else if (field.type === "checkbox") {
    valid = wrapper.querySelectorAll('input[type="checkbox"]:checked').length > 0;
    message = "Please select at least one option.";
  } else {
    valid = field.value.trim() !== "";
  }

  wrapper.classList.toggle("invalid", !valid);
  const errorEl = wrapper.querySelector(".error-msg");
  if (errorEl) errorEl.textContent = valid ? "" : message;

  return valid;
}

function gatherFormData(form, photos) {
  const data = new FormData();

  for (const element of form.querySelectorAll("[name]")) {
    if (element.type === "file") continue;
    if ((element.type === "radio" || element.type === "checkbox") && !element.checked) continue;

    const value = element.value.trim();
    if (value) data.append(element.name, value);
  }

  for (const photo of photos) data.append("photos", photo);

  return data;
}
