const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const db = require("./db");

const ROOT = path.join(__dirname, "..", "..");
const DATA_DIR = path.join(ROOT, "data");
const UPLOAD_DIR = path.join(ROOT, "assets", "uploads");
const CONTENT_FILE = path.join(DATA_DIR, "content.json");
const ADMIN_FILE = path.join(DATA_DIR, "admin.json");
const BINDINGS = require("../../data/bindings.json");
const CONTENT_BLOB = "cms/content.json";
const ADMIN_BLOB = "cms/admin.json";
const CONTENT_KEY = "content";
const UPLOAD_PREFIX = "cms/uploads/";
const DEFAULT_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const COOKIE_NAME = "cms_token";
const SESSION_MAX_AGE = 60 * 60 * 12;

let blobModule = null;
let accessOrderPromise = null;

function blobConfigured() {
  return !!(
    process.env.BLOB_READ_WRITE_TOKEN ||
    (process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN)
  );
}

function dbConfigured() {
  return db.configured();
}

async function blobSdk() {
  if (!blobModule) blobModule = await import("@vercel/blob");
  return blobModule;
}

function accessOrder() {
  const mode = process.env.BLOB_ACCESS;
  if (mode === "private") return ["private", "public"];
  if (mode === "public") return ["public", "private"];
  return ["public", "private"];
}

function getAccessOrder() {
  if (!blobConfigured()) return Promise.resolve([]);
  if (!accessOrderPromise) accessOrderPromise = Promise.resolve(accessOrder());
  return accessOrderPromise;
}

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return fallback;
  }
}

function atomicWrite(file, text) {
  if (!fs.existsSync(path.dirname(file))) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

async function streamToString(stream) {
  if (!stream) return null;
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

async function readBlob(pathname) {
  if (!blobConfigured()) return null;
  const { get } = await blobSdk();
  let lastError;
  for (const access of await getAccessOrder()) {
    try {
      const result = await get(pathname, { access, useCache: false });
      if (!result || result.statusCode !== 200) return null;
      return await streamToString(result.stream);
    } catch (e) {
      lastError = e;
    }
  }
  if (lastError) throw lastError;
  return null;
}

async function readBlobStream(pathname) {
  if (!blobConfigured()) return null;
  const { get } = await blobSdk();
  let lastError;
  for (const access of await getAccessOrder()) {
    try {
      const result = await get(pathname, { access, useCache: false });
      if (!result || result.statusCode !== 200) return null;
      return result;
    } catch (e) {
      lastError = e;
    }
  }
  if (lastError) throw lastError;
  return null;
}

async function writeBlob(pathname, body, options = {}) {
  if (!blobConfigured()) return null;
  const { put } = await blobSdk();
  let lastError;
  for (const access of await getAccessOrder()) {
    try {
      return await put(
        pathname,
        body,
        Object.assign(
          { access, allowOverwrite: true, addRandomSuffix: false },
          options,
        ),
      );
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error("Blob write failed");
}

function normalizeGallery(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry) => entry && typeof entry === "object")
    .map((entry) => ({
      src: String(entry.src || "").trim(),
      alt: String(entry.alt || "").trim(),
      caption: String(entry.caption || "").trim(),
    }))
    .filter((entry) => /^(https?:\/\/|\/(?!\/))/i.test(entry.src));
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(record, password) {
  const hash = record && (record.hash || record.password_hash);
  const salt = record && (record.salt || record.password_salt);
  if (typeof hash !== "string" || typeof salt !== "string") {
    return false;
  }
  try {
    const expected = Buffer.from(hash, "hex");
    const actual = crypto.scryptSync(password, salt, expected.length);
    return (
      expected.length === actual.length &&
      crypto.timingSafeEqual(expected, actual)
    );
  } catch (e) {
    return false;
  }
}

// Brand palette is owned by style.css tokens (per theme). A stored CMS colors
// row overrides those tokens after load, which is the correct-then-revert flash
// and also breaks dark mode, so never serve it. Legacy brand identity is repaired.
function reconcileBrand(stored, defaults) {
  if (!stored || typeof stored !== "object") return stored;
  const def = (defaults && defaults.settings) || {};
  const s =
    stored.settings && typeof stored.settings === "object"
      ? stored.settings
      : (stored.settings = {});
  if ("colors" in s) delete s.colors;
  if (def.siteName && (!s.siteName || /kinetix/i.test(String(s.siteName)))) {
    s.siteName = def.siteName;
  }
  if (def.logoImage && (!s.logoImage || /kinetix/i.test(String(s.logoImage)))) {
    s.logoImage = def.logoImage;
  }
  if (def.email && (!s.email || /kinetix\.technologies/i.test(String(s.email)))) {
    s.email = def.email;
  }
  return stored;
}

async function getContent() {
  const defaults = readJsonFile(CONTENT_FILE, {});
  if (dbConfigured()) {
    const stored = await db.getKV(CONTENT_KEY);
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      return reconcileBrand(stored, defaults);
    }
    await db.setKV(CONTENT_KEY, defaults);
    return defaults;
  }
  if (blobConfigured()) {
    let text = null;
    try {
      text = await readBlob(CONTENT_BLOB);
    } catch (e) {}
    if (text) {
      try {
        const value = JSON.parse(text);
        if (value && typeof value === "object" && !Array.isArray(value)) {
          return reconcileBrand(value, defaults);
        }
      } catch (e) {}
    }
  }
  return reconcileBrand(readJsonFile(CONTENT_FILE, {}), defaults);
}

function syncCaseStudies(content) {
  const projects = (content.work && content.work.projects) || [];
  const cases = Array.isArray(content.caseStudies) ? content.caseStudies : [];
  projects.forEach((project) => {
    if (!project || !project.slug) return;
    let item = cases.find((entry) => entry && entry.slug === project.slug);
    if (!item) {
      item = { slug: project.slug };
      cases.push(item);
    }
    item.title = project.title || "Untitled project";
    item.tag = `${project.category || "Project"}${project.year ? " · " + project.year : ""}`;
    item.sub = project.description || "";
    item.client = item.title;
    item.service = project.category || "Project";
    item.year = project.year || "";
    item.image = project.image || "";
    const projectUrl = String(project.projectUrl || "").trim();
    item.projectUrl =
      projectUrl && !/^(https?:\/\/|\/)/i.test(projectUrl) ? "https://" + projectUrl : projectUrl;
    item.gallery = normalizeGallery(project.gallery);
    const blocks = Array.isArray(item.blocks) && item.blocks.length ? item.blocks.slice() : [];
    const lead =
      String(project.details || "").trim() ||
      String(project.description || "").trim() ||
      `A ${project.category || "project"} built by KIN8IX.`;
    const overviewIndex = blocks.findIndex((block) => block && block.eyebrow === "Overview");
    if (overviewIndex >= 0) blocks[overviewIndex] = { eyebrow: "Overview", lead };
    else blocks.unshift({ eyebrow: "Overview", lead });
    const bullets = (project.bullets || []).filter(Boolean);
    const fallbackBullets = bullets.length ? bullets : (project.tags || []).filter(Boolean);
    const bulletEyebrow = bullets.length ? "Key points" : "Capabilities";
    const bulletIndex = blocks.findIndex(
      (block) =>
        block &&
        (block.eyebrow === "Key points" || block.eyebrow === "Capabilities"),
    );
    if (fallbackBullets.length) {
      const block = { eyebrow: bulletEyebrow, bullets: fallbackBullets };
      if (bulletIndex >= 0) blocks[bulletIndex] = block;
      else blocks.push(block);
    } else if (bulletIndex >= 0) {
      blocks.splice(bulletIndex, 1);
    }
    const briefIndex = blocks.findIndex((block) => block && block.eyebrow === "The brief");
    if (project.description && project.details) {
      const block = { eyebrow: "The brief", paragraphs: [project.description] };
      if (briefIndex >= 0) blocks[briefIndex] = block;
      else blocks.push(block);
    } else if (briefIndex >= 0) {
      blocks.splice(briefIndex, 1);
    }
    item.blocks = blocks;
  });
  content.caseStudies = cases;
  return content;
}

async function saveContent(value) {
  if (dbConfigured()) {
    await db.setKV(CONTENT_KEY, value);
    return { storage: "db" };
  }
  const text = JSON.stringify(value, null, 2) + "\n";
  const blob = await writeBlob(CONTENT_BLOB, text, {
    contentType: "application/json",
  });
  if (blob) return { storage: "blob" };
  if (process.env.VERCEL) throw new Error("Blob storage not connected. In Vercel: Storage > Create/Connect > Blob, connect to project, redeploy.");
  atomicWrite(CONTENT_FILE, text);
  return { storage: "local" };
}

async function getAdmin() {
  if (dbConfigured()) {
    let stored = await db.getAdmin();
    if (!stored) {
      stored = {
        ...hashPassword(DEFAULT_PASSWORD),
        sessionKey: crypto.randomBytes(32).toString("hex"),
      };
      await db.setAdmin(stored);
    }
    if (!stored.sessionKey) {
      stored.sessionKey = crypto.randomBytes(32).toString("hex");
      await db.setAdmin(stored);
    }
    return stored;
  }
  let stored = null;
  if (blobConfigured()) {
    const text = await readBlob(ADMIN_BLOB);
    if (text) {
      try {
        const value = JSON.parse(text);
        if (value && value.hash && value.salt) stored = value;
      } catch (e) {}
    }
  }
  if (!stored) {
    const local = readJsonFile(ADMIN_FILE, null);
    if (local && local.hash && local.salt) stored = local;
  }
  const record = stored || hashPassword(DEFAULT_PASSWORD);
  let dirty = !stored;
  if (!record.sessionKey) {
    record.sessionKey = crypto.randomBytes(32).toString("hex");
    dirty = true;
  }
  if (dirty) {
    try {
      await saveAdmin(record);
    } catch (e) {}
  }
  return record;
}

async function saveAdmin(record) {
  const value = { ...record };
  if (!value.sessionKey) value.sessionKey = crypto.randomBytes(32).toString("hex");
  if (dbConfigured()) {
    await db.setAdmin(value);
    return { storage: "db" };
  }
  const text = JSON.stringify(value, null, 2) + "\n";
  const blob = await writeBlob(ADMIN_BLOB, text, {
    contentType: "application/json",
  });
  if (blob) return { storage: "blob" };
  if (process.env.VERCEL) throw new Error("Blob storage not connected. In Vercel: Storage > Create/Connect > Blob, connect to project, redeploy.");
  atomicWrite(ADMIN_FILE, text);
  return { storage: "local" };
}

function getBindings() {
  return BINDINGS;
}

function normalizePage(raw) {
  let value = decodeURIComponent(String(raw || "/"));
  value = value.split("?")[0].split("#")[0].replace(/^\/+/, "");
  if (!value) return "index.html";
  if (value.endsWith("/")) value += "index.html";
  if (/\.[a-z0-9]+$/i.test(value)) return value;
  return value + ".html";
}

function normalizeMediaPath(value) {
  let pathname = String(value || "").trim().replace(/^\/+/, "");
  if (pathname.startsWith("assets/uploads/")) {
    pathname = UPLOAD_PREFIX + pathname.slice("assets/uploads/".length);
  }
  if (!pathname.startsWith(UPLOAD_PREFIX)) return null;
  if (/[\\]|\.\./.test(pathname)) return null;
  return pathname;
}

function uploadPath(name, ext) {
  const base =
    String(name || "image")
      .toLowerCase()
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "image";
  return `${UPLOAD_PREFIX}${base}-${Date.now().toString(36)}.${ext}`;
}

async function saveUpload(buffer, name, ext, contentType) {
  if (dbConfigured()) {
    if (!blobConfigured()) {
      throw new Error("Blob storage not connected. In Vercel: Storage > Create/Connect > Blob, connect to project, redeploy.");
    }
    const blob = await writeBlob(uploadPath(name, ext), buffer, {
      contentType,
      addRandomSuffix: true,
      allowOverwrite: false,
    });
    await db.addUpload(
      blob.pathname,
      blob.url,
      contentType,
      buffer.length,
    );
    return {
      path: "/api/media?path=" + encodeURIComponent(blob.pathname),
      storage: "db+blob",
      blob,
    };
  }
  if (blobConfigured()) {
    const blob = await writeBlob(uploadPath(name, ext), buffer, {
      contentType,
      addRandomSuffix: true,
      allowOverwrite: false,
    });
    return {
      path: "/api/media?path=" + encodeURIComponent(blob.pathname),
      storage: "blob",
      blob,
    };
  }
  if (process.env.VERCEL) throw new Error("Blob storage not connected. In Vercel: Storage > Create/Connect > Blob, connect to project, redeploy.");
  const filename = path.basename(uploadPath(name, ext));
  atomicWrite(path.join(UPLOAD_DIR, filename), buffer);
  return {
    path: "/assets/uploads/" + filename,
    storage: "local",
  };
}

async function getMedia(pathname) {
  const blobPath = normalizeMediaPath(pathname);
  if (blobConfigured() && blobPath) {
    const result = await readBlobStream(blobPath);
    if (!result) return null;
    if (dbConfigured()) {
      const row = await db.getUpload(blobPath);
      if (!row) {
        await db.addUpload(
          blobPath,
          result.blob.url || "",
          result.blob.contentType || "application/octet-stream",
          0,
        );
      }
    }
    return {
      stream: result.stream,
      contentType: result.blob.contentType || "application/octet-stream",
    };
  }
  const localName = path.basename(pathname || "");
  const file = path.join(UPLOAD_DIR, localName);
  if (!localName || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return null;
  }
  return {
    stream: fs.createReadStream(file),
    contentType: "application/octet-stream",
  };
}

function base64url(value) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64url(value) {
  return Buffer.from(String(value).replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

async function sessionSecret() {
  const admin = await getAdmin();
  return (
    admin.sessionKey ||
    process.env.CMS_SECRET ||
    "kin8ix-cms-secret"
  );
}

async function createSession() {
  const payload = base64url(
    JSON.stringify({ exp: Date.now() + SESSION_MAX_AGE * 1000 }),
  );
  const signature = crypto
    .createHmac("sha256", await sessionSecret())
    .update(payload)
    .digest("base64url");
  return payload + "." + signature;
}

async function validSession(token) {
  if (!token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expected = crypto
    .createHmac("sha256", await sessionSecret())
    .update(parts[0])
    .digest();
  let actual;
  try {
    actual = fromBase64url(parts[1]);
  } catch (e) {
    return false;
  }
  if (actual.length !== expected.length) return false;
  if (!crypto.timingSafeEqual(actual, expected)) return false;
  try {
    const payload = JSON.parse(fromBase64url(parts[0]).toString("utf8"));
    return !!payload.exp && payload.exp > Date.now();
  } catch (e) {
    return false;
  }
}

function getToken(req) {
  const header = (req.headers && req.headers.cookie) || "";
  const match = header.match(/(?:^|;\s*)cms_token=([^;]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch (e) {
    return match[1];
  }
}

async function isAuthed(req) {
  return validSession(getToken(req));
}

async function sessionCookie() {
  return `${COOKIE_NAME}=${await createSession()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE}`;
}

function clearCookie() {
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data).replace(/</g, "\\u003c");
  res.writeHead(
    status,
    Object.assign(
      {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
      headers,
    ),
  );
  res.end(body);
}

function readBody(req, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

module.exports = {
  blobSdk,
  getAccessOrder,
  readBlobStream,

  DEFAULT_PASSWORD,
  UPLOAD_DIR,
  blobConfigured,
  dbConfigured,
  clearCookie,
  createSession,
  getAdmin,
  getBindings,
  getContent,
  getMedia,
  getToken,
  hashPassword,
  isAuthed,
  normalizeMediaPath,
  normalizePage,
  readBody,
  saveAdmin,
  saveContent,
  saveUpload,
  syncCaseStudies,
  sendJson,
  sessionCookie,
  validSession,
  verifyPassword,
};
