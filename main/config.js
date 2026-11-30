const { app, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

try {
  const dotenv = require('dotenv');
  const envCandidates = [
    path.join(__dirname, '..', '.env'),
    path.join(path.dirname(process.execPath), '.env')
  ];
  try {
    if (app && typeof app.getPath === 'function') {
      envCandidates.push(path.join(app.getPath('userData'), '.env'));
    }
  } catch (e) {}
  for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath });
    }
  }
} catch (e) {}

const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.opus', '.wma']);

const AUDIO_MIME_TYPES = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.opus': 'audio/opus',
  '.wma': 'audio/x-ms-wma'
};

function safeOpenExternal(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      shell.openExternal(url);
    }
  } catch (e) {}
}

function validateId(id) {
  if (id === undefined || id === null) return null;
  const s = String(id).trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(s)) return null;
  return s;
}

function validateNumericId(id) {
  if (id === undefined || id === null) return null;
  const s = String(id).trim();
  if (!/^\d{1,32}$/.test(s)) return null;
  return s;
}

function validateTrack(track) {
  if (!track || typeof track !== 'object' || Array.isArray(track)) return null;
  if (typeof track.title !== 'string' || track.title.length > 500) return null;
  if (typeof track.artist !== 'string' || track.artist.length > 500) return null;

  if (track.id !== undefined && track.id !== null && track.id !== '') {
    if (!validateId(track.id)) return null;
  }

  if (track.source !== undefined && track.source !== null) {
    if (typeof track.source !== 'string' || !['soundcloud', 'youtube', 'local'].includes(track.source)) {
      return null;
    }
  }

  if (track.permalinkUrl !== undefined && track.permalinkUrl !== null && track.permalinkUrl !== '') {
    if (typeof track.permalinkUrl !== 'string' || track.permalinkUrl.length > 2048) return null;
    if (!/^https?:\/\//i.test(track.permalinkUrl)) return null;
  }

  if (track.filePath !== undefined && track.filePath !== null) {
    if (typeof track.filePath !== 'string' || track.filePath.length > 1024) return null;
  }

  return track;
}

function getUserDataDir() {
  try {
    if (app && typeof app.getPath === 'function') {
      return app.getPath('userData');
    }
  } catch (e) {}
  return path.join(os.homedir(), '.pulse-player');
}

function getClientIdCachePath() {
  try {
    if (app && typeof app.getPath === 'function') {
      return path.join(app.getPath('userData'), 'sc_client_id.json');
    }
  } catch (e) {}
  return path.join(os.tmpdir(), 'pulse_sc_client_id.json');
}

function getDownloadDir() {
  const docsDir = (typeof app !== 'undefined' && app && app.getPath)
    ? app.getPath('documents')
    : path.join(os.homedir(), 'Documents');
  const dir = path.join(docsDir, 'SC-Player');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Auto-migrate from legacy Downloads/SC-Player if needed
  try {
    const oldDir = path.join(os.homedir(), 'Downloads', 'SC-Player');
    if (fs.existsSync(oldDir)) {
      const items = fs.readdirSync(oldDir);
      for (const item of items) {
        const src = path.join(oldDir, item);
        const dest = path.join(dir, item);
        if (!fs.existsSync(dest)) {
          try {
            fs.renameSync(src, dest);
          } catch (err) {
            try { fs.copyFileSync(src, dest); } catch (e) {}
          }
        }
      }
    }
  } catch (e) {}

  return dir;
}

function getCoverCacheDir() {
  const dir = path.join(getUserDataDir(), 'cover_cache');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function sanitizeFilename(name) {
  return String(name || 'Unknown').replace(/[\\/:*?"<>|]/g, '_').substring(0, 100);
}

function isPathInsideDir(targetPath, baseDir) {
  if (!targetPath || !baseDir) return false;
  const resolvedTarget = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  const cmpTarget = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;
  const cmpBase = process.platform === 'win32' ? resolvedBase.toLowerCase() : resolvedBase;
  const rel = path.relative(cmpBase, cmpTarget);
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

module.exports = {
  ALLOWED_AUDIO_EXTS,
  AUDIO_MIME_TYPES,
  safeOpenExternal,
  validateId,
  validateNumericId,
  validateTrack,
  getUserDataDir,
  getClientIdCachePath,
  getDownloadDir,
  getCoverCacheDir,
  sanitizeFilename,
  isPathInsideDir
};
