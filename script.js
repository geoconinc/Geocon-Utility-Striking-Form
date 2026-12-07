document.addEventListener("DOMContentLoaded", () => {
  const { SUBMIT_TIMEOUT_MS, withTimeout, fetchWithTimeout, describeSubmitFailure, clearSubmitError, showSubmitError } =
    SubmitHelpers;

  const form = document.getElementById("strikeForm");
  const locatorRadios = document.querySelectorAll('input[name="privateLocator"]');
  const locatorHiredGroup = document.getElementById("locatorHiredGroup");
  const locatorNotHiredGroup = document.getElementById("locatorNotHiredGroup");
  const uploadArea = document.getElementById("uploadArea");
  const photoInput = document.getElementById("photoUpload");
  const photoPreview = document.getElementById("photoPreview");
  const successOverlay = document.getElementById("successOverlay");
  const submitBtn = document.getElementById("submitBtn");

  let uploadedFiles = [];

  // ---- Conditional fields for Q12 ----
  locatorRadios.forEach((radio) => {
    radio.addEventListener("change", () => {
      const value = radio.value;
      locatorHiredGroup.style.display = value === "Yes" ? "block" : "none";
      locatorNotHiredGroup.style.display = value === "No" ? "block" : "none";
    });
  });

  // ---- Utility type "Other" — show text input when checked ----
  const utilityOtherCheck = document.getElementById("utilityTypeOtherCheck");
  const utilityOtherWrap = document.getElementById("utilityOtherWrap");
  if (utilityOtherCheck && utilityOtherWrap) {
    utilityOtherCheck.addEventListener("change", () => {
      utilityOtherWrap.style.display = utilityOtherCheck.checked ? "block" : "none";
    });
  }

  // ---- Photo upload handling ----
  uploadArea.addEventListener("dragover", (e) => {
    e.preventDefault();
    uploadArea.classList.add("dragover");
  });

  uploadArea.addEventListener("dragleave", () => {
    uploadArea.classList.remove("dragover");
  });

  uploadArea.addEventListener("drop", (e) => {
    e.preventDefault();
    uploadArea.classList.remove("dragover");
    handleFiles(e.dataTransfer.files);
  });

  photoInput.addEventListener("change", () => {
    handleFiles(photoInput.files);
    photoInput.value = "";
  });

  function handleFiles(fileList) {
    const { accepted, message } = PhotoLimits.takePhotosWithinLimit(fileList);
    PhotoLimits.setPhotoSizeError(uploadArea, message);

    accepted.forEach((file) => {
      uploadedFiles.push(file);
      renderThumbnail(file, uploadedFiles.length - 1);
    });
  }

  function renderThumbnail(file, index) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const thumb = document.createElement("div");
      thumb.className = "photo-thumb";
      thumb.dataset.index = index;
      thumb.innerHTML =
        `<img src="${e.target.result}" alt="Photo">` +
        `<button type="button" class="remove-photo" title="Remove">&times;</button>`;

      thumb.querySelector(".remove-photo").addEventListener("click", () => {
        uploadedFiles[index] = null;
        thumb.remove();
      });

      photoPreview.appendChild(thumb);
    };
    reader.readAsDataURL(file);
  }

  // ---- Validation ----
  function validateField(field) {
    const wrapper = field.closest(".field");
    if (!wrapper || !wrapper.classList.contains("required")) return true;

    let valid = true;
    let message = "This field is required.";

    if (field.type === "radio") {
      const checked = wrapper.querySelector('input[type="radio"]:checked');
      valid = !!checked;
    } else if (field.type === "checkbox") {
      const checked = wrapper.querySelectorAll('input[type="checkbox"]:checked');
      valid = checked.length > 0;
      message = "Please select at least one option.";
    } else {
      valid = field.value.trim() !== "";
    }

    const errorEl = wrapper.querySelector(".error-msg");
    if (!valid) {
      wrapper.classList.add("invalid");
      if (errorEl) errorEl.textContent = message;
    } else {
      wrapper.classList.remove("invalid");
      if (errorEl) errorEl.textContent = "";
    }

    return valid;
  }

  // ---- Form submission ----
  form.addEventListener("submit", (e) => {
    e.preventDefault();

    let firstInvalid = null;
    let allValid = true;

    const requiredFields = form.querySelectorAll(".field.required");
    requiredFields.forEach((wrapper) => {
      const input =
        wrapper.querySelector("input:not([type='radio']):not([type='checkbox'])") ||
        wrapper.querySelector("textarea");
      const radios = wrapper.querySelectorAll('input[type="radio"]');
      const checkboxes = wrapper.querySelectorAll('input[type="checkbox"]');

      let valid;
      if (radios.length > 0) {
        valid = validateField(radios[0]);
      } else if (checkboxes.length > 0) {
        valid = validateField(checkboxes[0]);
      } else if (input) {
        valid = validateField(input);
      }

      if (!valid && !firstInvalid) {
        firstInvalid = wrapper;
        allValid = false;
      } else if (!valid) {
        allValid = false;
      }
    });

    if (!allValid) {
      firstInvalid.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    clearSubmitError(form);
    submitBtn.disabled = true;
    submitBtn.textContent = "Submitting…";

    prepareAndSubmit();
  });

  async function prepareAndSubmit() {
    const deadline = Date.now() + SUBMIT_TIMEOUT_MS;
    let photos;
    try {
      photos = await withTimeout(
        PhotoLimits.preparePhotosForUpload(uploadedFiles.filter(Boolean)),
        deadline - Date.now()
      );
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

    submitReport(gatherFormData(photos), deadline);
  }

  function gatherFormData(photos) {
    const data = new FormData();

    data.append("projectNumber", getValue("projectNumber"));
    data.append("projectName", getValue("projectName"));
    data.append("reporterName", getValue("reporterName"));
    data.append("projectManager", getValue("projectManager"));
    data.append("employeesOnSite", getValue("employeesOnSite"));
    data.append("strikeDate", getValue("strikeDate"));
    data.append("strikeTime", getValue("strikeTime"));
    data.append("clientContact", getValue("clientContact"));
    data.append("clientPhone", getValue("clientPhone"));
    data.append("digAlertTicket", getValue("digAlertTicket"));
    data.append("digAlertExplanation", getValue("digAlertExplanation"));

    const locator = form.querySelector('input[name="privateLocator"]:checked');
    data.append("privateLocator", locator ? locator.value : "");
    data.append("locatorSubcontractor", getValue("locatorSubcontractor"));
    data.append("locatorWhyNot", getValue("locatorWhyNot"));
    data.append("drillingSubcontractor", getValue("drillingSubcontractor"));

    const utilityTypeChecked = Array.from(form.querySelectorAll('input[name="utilityType"]:checked'));
    const utilityTypeOtherText = getValue("utilityTypeOther");
    const utilityTypes = utilityTypeChecked.map((cb) => {
      if (cb.value === "Other" && utilityTypeOtherText) return "Other: " + utilityTypeOtherText;
      return cb.value;
    });
    data.append("utilityType", utilityTypes.join(", "));

    data.append("description", getValue("description"));

    photos.forEach((file) => {
      data.append("photos", file);
    });

    return data;
  }

  function getValue(id) {
    const el = document.getElementById(id);
    return el ? el.value.trim() : "";
  }

  async function submitReport(formData, deadline = Date.now() + SUBMIT_TIMEOUT_MS) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Submitting…";

    let response;
    let bodyText = "";
    try {
      const isLocalExpress = window.location.port === "3000" && window.location.hostname === "localhost";
      const submitUrl = isLocalExpress ? "/api/submit" : "/.netlify/functions/submit";
      response = await fetchWithTimeout(
        submitUrl,
        {
          method: "POST",
          body: formData,
        },
        deadline - Date.now()
      );

      bodyText = await response.text();
      let result = {};
      try {
        result = bodyText ? JSON.parse(bodyText) : {};
      } catch (e) {
        console.error("Server response was not JSON. Status:", response.status, "Body:", bodyText);
        throw new Error(describeSubmitFailure({ response, bodyText }));
      }

      if (!response.ok || !result.success) {
        throw new Error(describeSubmitFailure({ response, bodyText }));
      }

      clearSubmitError(form);
      showSuccess();
    } catch (err) {
      showSubmitError(form, describeSubmitFailure({ err, response, bodyText }));
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit";
    }
  }

  function showSuccess() {
    submitBtn.disabled = false;
    submitBtn.textContent = "Submit";
    successOverlay.classList.add("visible");
  }

  // Clear inline validation on input
  form.addEventListener("input", (e) => {
    const wrapper = e.target.closest(".field");
    if (wrapper && wrapper.classList.contains("invalid")) {
      validateField(e.target);
    }
  });

  form.addEventListener("change", (e) => {
    const wrapper = e.target.closest(".field");
    if (wrapper && wrapper.classList.contains("invalid")) {
      validateField(e.target);
    }
  });
});
