// Keep this in step with the server default (MAX_IMAGE_SIZE_MB, 25).
// A full-resolution iPhone photo is accepted up to that size. Netlify
// base64-encodes the request and rejects bodies over 6 MB, so anything
// that would not fit is resized before it is sent.
const MAX_PHOTO_MB = 25;
const MAX_PHOTO_BYTES = MAX_PHOTO_MB * 1024 * 1024;
const UPLOAD_BUDGET_BYTES = Math.floor(3.5 * 1024 * 1024);

function formatMb(bytes) {
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? String(Math.round(mb)) : mb.toFixed(1);
}

function oversizeMessage(files) {
  if (files.length === 0) return "";

  const details = files.map((file) => `${file.name} (${formatMb(file.size)} MB)`).join(", ");
  const intro = files.length === 1 ? "This photo is" : "These photos are";
  return `${intro} over the ${MAX_PHOTO_MB} MB limit: ${details}.`;
}

const IMAGE_TYPES_BY_EXTENSION = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
};

function extensionOf(name) {
  const match = /\.([^.]+)$/.exec(name || "");
  return match ? match[1].toLowerCase() : "";
}

function isImageFile(file) {
  if (file.type && file.type.startsWith("image/")) return true;
  return Boolean(IMAGE_TYPES_BY_EXTENSION[extensionOf(file.name)]);
}

// iPhone sometimes hands the browser a photo with a blank type. Give it one
// so the server still recognizes it as an image.
function ensureImageType(file) {
  if (file.type && file.type.startsWith("image/")) return file;
  const type = IMAGE_TYPES_BY_EXTENSION[extensionOf(file.name)];
  if (!type) return file;
  return new File([file], file.name, { type, lastModified: file.lastModified });
}

function takePhotosWithinLimit(fileList) {
  const accepted = [];
  const rejected = [];

  for (const file of Array.from(fileList || [])) {
    if (!isImageFile(file)) continue;
    if (file.size > MAX_PHOTO_BYTES) rejected.push(file);
    else accepted.push(ensureImageType(file));
  }

  return { accepted, message: oversizeMessage(rejected) };
}

function setPhotoSizeError(uploadArea, message) {
  const field = uploadArea.closest(".field");
  if (!field) return;

  const errorEl = field.querySelector(".photo-size-error");
  const text = message || "";
  if (errorEl) errorEl.textContent = text;
  field.classList.toggle("invalid", text.length > 0);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`"${file.name}" could not be read.`));
    };
    image.src = url;
  });
}

async function loadScaled(file, maxEdge) {
  const image = await loadImage(file);
  const longEdge = Math.max(image.naturalWidth, image.naturalHeight) || 1;
  const scale = Math.min(1, maxEdge / longEdge);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));

  try {
    return await createImageBitmap(image, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: "high",
    });
  } catch (err) {
    return createImageBitmap(image);
  }
}

function renderJpeg(bitmap, scale, quality) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not resize the photo."));
    }, "image/jpeg", quality);
  });
}

function toJpegFile(file, blob) {
  const base = file.name.replace(/\.[^.]+$/, "") || "photo";
  return new File([blob], `${base}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
}

async function compressToMaxBytes(file, maxBytes) {
  let bitmap;
  try {
    bitmap = await loadScaled(file, 2560);
  } catch (err) {
    throw new Error(`"${file.name}" is too large to send and could not be resized.`);
  }

  try {
    for (const scale of [1, 0.8, 0.6, 0.45]) {
      for (const quality of [0.85, 0.75, 0.65]) {
        const blob = await renderJpeg(bitmap, scale, quality);
        if (blob.size <= maxBytes) return toJpegFile(file, blob);
      }
    }
  } finally {
    bitmap.close();
  }

  throw new Error(`"${file.name}" is too large to send. Maximum size is ${MAX_PHOTO_MB} MB per photo.`);
}

async function preparePhotosForUpload(files) {
  const list = files.filter(Boolean);
  if (list.length === 0) return [];

  const total = list.reduce((sum, file) => sum + file.size, 0);
  if (total <= UPLOAD_BUDGET_BYTES) return list;

  const perFile = Math.floor(UPLOAD_BUDGET_BYTES / list.length);
  const prepared = [];
  for (const file of list) {
    prepared.push(file.size <= perFile ? file : await compressToMaxBytes(file, perFile));
  }
  return prepared;
}

window.PhotoLimits = {
  MAX_PHOTO_MB,
  takePhotosWithinLimit,
  setPhotoSizeError,
  preparePhotosForUpload,
};
