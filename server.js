require("dotenv").config();

const express = require("express");
const multer = require("multer");
const path = require("path");
const nodemailer = require("nodemailer");
const azureDraftStore = require("./lib/draft-store-azure");
const fileDraftStore = require("./lib/draft-store-file");
const { submitReport, readDraftForPrefill } = require("./lib/submit-report");
const { toErrorResponse } = require("./lib/http");

const app = express();
const PORT = process.env.PORT || 3000;

// The deployed site always uses Azure. Locally it is used too when a connection
// string is configured, so the same code path can be exercised against Azurite;
// otherwise drafts go to disk and development works offline.
const draftStore = process.env.AZURE_STORAGE_CONNECTION_STRING ? azureDraftStore : fileDraftStore;

const MAX_IMAGE_SIZE_BYTES = (parseInt(process.env.MAX_IMAGE_SIZE_MB || "25", 10) || 25) * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith("image/")) cb(null, true);
    else cb(new Error("Only image files are allowed."));
  },
});

function uploadPhotos(req, res, next) {
  upload.array("photos", 20)(req, res, (err) => {
    if (!err) {
      next();
      return;
    }

    const limitMb = Math.round(MAX_IMAGE_SIZE_BYTES / (1024 * 1024));
    if (err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        success: false,
        error: `A photo is too large. Maximum size is ${limitMb} MB per photo.`,
      });
      return;
    }

    res.status(400).json({
      success: false,
      error: err.message || "Could not upload the photos.",
    });
  });
}

function createTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || "587", 10),
    secure: process.env.SMTP_SECURE === "true",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

function buildEmailHtml(data, attachmentCount = 0) {
  const field = (label, value) =>
    value ? `<tr><td style="padding:6px 12px;font-weight:600;vertical-align:top;white-space:nowrap;">${label}</td><td style="padding:6px 12px;">${value}</td></tr>` : "";

  const photoSection = attachmentCount > 0
    ? `<h3 style="margin-top:24px;">Photos</h3>
       <p style="margin-bottom:8px;color:#555;">Photo(s) are attached to this email — you can save or download them from the attachments.</p>`
    : "";

  return `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:680px;margin:0 auto;">
      <div style="background:#0B5E5B;color:#fff;padding:18px 24px;border-radius:8px 8px 0 0;">
        <h2 style="margin:0;">Utility Strike Report</h2>
      </div>
      <div style="padding:16px 24px;background:#fff;border:1px solid #ddd;border-top:none;border-radius:0 0 8px 8px;">
        <table style="width:100%;border-collapse:collapse;">
          ${field("Project #", data.projectNumber)}
          ${field("Project Name", data.projectName)}
          ${field("Reporter", data.reporterName)}
          ${field("Project Manager", data.projectManager)}
          ${field("Employee(s) On-Site", data.employeesOnSite)}
          ${field("Date of Strike", data.strikeDate)}
          ${field("Time of Strike", data.strikeTime)}
          ${field("Client Contact", data.clientContact)}
          ${field("Client Phone", data.clientPhone)}
          ${field("Dig Alert Ticket #", data.digAlertTicket)}
          ${field("Dig Alert Explanation", data.digAlertExplanation)}
          ${field("Private Locator Hired?", data.privateLocator)}
          ${field("Locator Subcontractor", data.locatorSubcontractor)}
          ${field("Why No Locator?", data.locatorWhyNot)}
          ${field("Drilling Subcontractor", data.drillingSubcontractor)}
          ${field("Utility Type(s)", data.utilityType)}
          ${field("Description", data.description)}
        </table>
        ${photoSection}
      </div>
    </div>`;
}

function getEmailRecipients() {
  const to = [];
  const emailTo = process.env.EMAIL_TO || "";
  emailTo.split(",").forEach((addr) => {
    const a = addr.trim();
    if (a) to.push(a);
  });
  const legal = process.env.LEGAL_EMAIL || process.env.EMAIL_TO_LEGAL;
  if (legal && legal.trim()) to.push(legal.trim());
  return [...new Set(to)].join(", ");
}

async function sendEmail(data, files = []) {
  const recipients = getEmailRecipients();
  if (!recipients) throw new Error("No email recipients configured. Set EMAIL_TO (and optionally LEGAL_EMAIL) in .env");
  const transporter = createTransporter();
  const subject = `Utility Strike Report – ${data.projectName || "No Project Name"} (${data.strikeDate || "No Date"})`;

  const attachments = files.map((file, i) => ({
    filename: file.originalname || `photo-${i + 1}.jpg`,
    content: file.buffer,
  }));

  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: recipients,
    subject,
    html: buildEmailHtml(data, files.length),
    attachments: attachments.length > 0 ? attachments : undefined,
  });
}

app.use(express.static(path.join(__dirname)));

app.post("/api/submit", uploadPhotos, async (req, res) => {
  try {
    const data = req.body;
    const files = req.files || [];

    await sendEmail(data, files);

    res.json({ success: true });
  } catch (err) {
    console.error("Submission error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Local mirrors of netlify/functions/submit-report.js and draft.js for the
// injury and offensive behavior forms. The /api/submit route above is untouched
// and still serves the utility strike form.
app.post("/api/submit-report", uploadPhotos, async (req, res) => {
  try {
    const files = (req.files || []).map((file, index) => ({
      filename: file.originalname || `photo-${index + 1}.jpg`,
      content: file.buffer,
    }));

    await submitReport({ body: req.body, files, draftStore });

    res.json({ success: true });
  } catch (err) {
    const { status, body } = toErrorResponse(err, "Could not send the report. Please try again.");
    res.status(status).json(body);
  }
});

app.get("/api/draft", async (req, res) => {
  try {
    const payload = await readDraftForPrefill(draftStore, req.query.id);
    res.json({ success: true, ...payload });
  } catch (err) {
    const { status, body } = toErrorResponse(err, "Could not load the saved report.");
    res.status(status).json(body);
  }
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
