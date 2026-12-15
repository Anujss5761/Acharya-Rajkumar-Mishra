// Booking form uploads: kundli (PDF or image), palm photos, recent photo.
// Files are checked by their actual content (not the name), photos are shrunk to ~1600px JPEG,
// and everything is stored in Postgres (Render's free disk is wiped on every restart).
const multer = require("multer");
const sharp = require("sharp");

const MAX_RAW = 10 * 1024 * 1024; // what the phone may send per file
const MAX_PDF = 5 * 1024 * 1024; // PDFs are stored as-is

const FIELDS = [
  { name: "kundli", label: "Previous kundli / horoscope", required: false, pdf: true },
  { name: "leftHand", label: "Left hand image", required: true, pdf: false },
  { name: "rightHand", label: "Right hand image", required: true, pdf: false },
  { name: "photo", label: "Recent photograph", required: false, pdf: false }
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RAW, files: FIELDS.length, fields: 40, fieldSize: 10 * 1024 }
}).fields(FIELDS.map((f) => ({ name: f.name, maxCount: 1 })));

/** Runs multer; never throws – upload problems become friendly messages in req.uploadErrors. */
function receive(req, res, next) {
  upload(req, res, (err) => {
    req.uploadErrors = [];
    if (err) {
      req.uploadErrors.push(
        err.code === "LIMIT_FILE_SIZE"
          ? "One of the files is larger than 10 MB. Please choose a smaller photo or PDF."
          : "The upload could not be read. Please try again."
      );
      req.files = {};
    }
    next();
  });
}

function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.slice(0, 4).toString("latin1") === "RIFF" && buf.slice(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (buf.slice(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (buf.slice(4, 8).toString("latin1") === "ftyp") return "image/heic";
  return null;
}

const safeName = (s) => String(s || "file").replace(/[^\w.\- ]+/g, "_").slice(0, 80);

/**
 * Validates and prepares the uploaded files.
 * Returns { files: [{kind, filename, mime, size, data}], errors: [] }.
 */
async function prepare(reqFiles = {}) {
  const files = [];
  const errors = [];
  for (const f of FIELDS) {
    const got = reqFiles[f.name] && reqFiles[f.name][0];
    if (!got || !got.size) {
      if (f.required) errors.push(`Please upload the ${f.label.toLowerCase()}.`);
      continue;
    }
    const type = sniff(got.buffer);
    if (type === "image/heic") {
      errors.push(`${f.label}: HEIC photos aren't supported. Please choose a JPG/PNG photo (on iPhone: Settings → Camera → Formats → Most Compatible).`);
      continue;
    }
    if (!type || (type === "application/pdf" && !f.pdf)) {
      errors.push(`${f.label}: please upload ${f.pdf ? "a PDF or a photo (JPG, PNG)" : "a photo (JPG or PNG)"}.`);
      continue;
    }
    if (type === "application/pdf") {
      if (got.size > MAX_PDF) {
        errors.push(`${f.label}: the PDF is larger than 5 MB.`);
        continue;
      }
      files.push({ kind: f.name, filename: safeName(got.originalname), mime: type, size: got.size, data: got.buffer });
      continue;
    }
    try {
      const data = await sharp(got.buffer, { failOn: "error" })
        .rotate() // respect phone orientation
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 80, mozjpeg: true })
        .toBuffer();
      const base = safeName(got.originalname).replace(/\.[^.]+$/, "");
      files.push({ kind: f.name, filename: `${base || f.name}.jpg`, mime: "image/jpeg", size: data.length, data });
    } catch {
      errors.push(`${f.label}: this image couldn't be opened. Please try another photo.`);
    }
  }
  return { files, errors };
}

const KIND_LABELS = Object.fromEntries(FIELDS.map((f) => [f.name, f.label]));

module.exports = { receive, prepare, FIELDS, KIND_LABELS };
