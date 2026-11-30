const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const {
  ALLOWED_AUDIO_EXTS,
  getUserDataDir,
  getDownloadDir,
  getCoverCacheDir,
  sanitizeFilename,
  isPathInsideDir
} = require('./config');

const allowedLocalAudioPaths = new Set();

function normalizeAudioPathKey(p) {
  const resolved = path.resolve(String(p));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function registerAllowedAudioFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    const resolved = path.resolve(filePath);
    const ext = path.extname(resolved).toLowerCase();
    if (!ALLOWED_AUDIO_EXTS.has(ext)) return false;
    if (!fs.existsSync(resolved)) return false;
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return false;

    allowedLocalAudioPaths.add(normalizeAudioPathKey(resolved));
    try {
      const real = fs.realpathSync(resolved);
      allowedLocalAudioPaths.add(normalizeAudioPathKey(real));
    } catch (e) {}
    return true;
  } catch (e) {
    return false;
  }
}

function registerAllowedFromTrackList(items) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.filePath === 'string' && item.filePath) {
      registerAllowedAudioFile(item.filePath);
    }
    if (Array.isArray(item.tracks)) {
      registerAllowedFromTrackList(item.tracks);
    }
  }
}

function loadAllowedAudioPathsFromBackups() {
  const userDir = getUserDataDir();
  const backupFiles = [
    path.join(userDir, 'local_tracks.json'),
    path.join(userDir, 'favorites_autobackup.json'),
    path.join(userDir, 'playlists_autobackup.json')
  ];
  for (const file of backupFiles) {
    try {
      if (fs.existsSync(file)) {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        registerAllowedFromTrackList(data);
      }
    } catch (e) {}
  }
}

function isAllowedAudioPath(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    const resolved = path.resolve(filePath);
    const ext = path.extname(resolved).toLowerCase();
    if (!ALLOWED_AUDIO_EXTS.has(ext)) return false;
    if (!fs.existsSync(resolved)) return false;
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return false;

    const real = fs.realpathSync(resolved);
    const dlDir = getDownloadDir();
    let realDlDir = dlDir;
    try { realDlDir = fs.realpathSync(dlDir); } catch (e) {}

    if (isPathInsideDir(real, realDlDir)) {
      return true;
    }
    if (allowedLocalAudioPaths.has(normalizeAudioPathKey(real)) ||
        allowedLocalAudioPaths.has(normalizeAudioPathKey(resolved))) {
      return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

function decodeUtf16Be(buf) {
  const evenLen = buf.length - (buf.length % 2);
  if (evenLen <= 0) return '';
  const copy = Buffer.from(buf.subarray(0, evenLen));
  copy.swap16();
  return copy.toString('utf16le').replace(/\0/g, '').trim();
}

function decodeId3Text(buf) {
  if (!buf || buf.length < 2) return '';
  const enc = buf[0];
  const content = buf.subarray(1);
  if (enc === 0) {
    return content.toString('latin1').replace(/\0/g, '').trim();
  }
  if (enc === 1) {
    // UTF-16 with BOM
    if (content.length >= 2 && content[0] === 0xFE && content[1] === 0xFF) {
      return decodeUtf16Be(content.subarray(2));
    }
    if (content.length >= 2 && content[0] === 0xFF && content[1] === 0xFE) {
      return content.subarray(2).toString('utf16le').replace(/\0/g, '').trim();
    }
    return content.toString('utf16le').replace(/\0/g, '').trim();
  }
  if (enc === 2) {
    // UTF-16BE without BOM (Node lacks native 'utf16be' encoding)
    return decodeUtf16Be(content);
  }
  return content.toString('utf8').replace(/\0/g, '').trim();
}

function detectImageExtension(imgBuf, mime) {
  if (imgBuf && imgBuf.length >= 4) {
    if (imgBuf[0] === 0x89 && imgBuf[1] === 0x50 && imgBuf[2] === 0x4E && imgBuf[3] === 0x47) return '.png';
    if (imgBuf[0] === 0xFF && imgBuf[1] === 0xD8 && imgBuf[2] === 0xFF) return '.jpg';
  }
  return (mime && mime.toLowerCase().includes('png')) ? '.png' : '.jpg';
}

function parseAudioFile(filePath, { register = true } = {}) {
  if (!filePath || typeof filePath !== 'string') return null;
  let resolvedPath;
  try {
    resolvedPath = path.resolve(filePath);
    if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) return null;
  } catch (e) {
    return null;
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  if (!ALLOWED_AUDIO_EXTS.has(ext)) return null;

  if (register) {
    registerAllowedAudioFile(resolvedPath);
  }

  const hash = crypto.createHash('md5').update(resolvedPath.toLowerCase()).digest('hex').slice(0, 12);
  const baseName = path.basename(resolvedPath, ext);
  let artist = 'Локальный трек';
  let title = baseName;
  let artworkUrl = '';

  if (baseName.includes(' - ')) {
    const parts = baseName.split(' - ');
    artist = parts[0].trim();
    title = parts.slice(1).join(' - ').trim();
  }

  let fd = null;
  try {
    fd = fs.openSync(resolvedPath, 'r');
    const headerBuf = Buffer.alloc(10);
    const headerRead = fs.readSync(fd, headerBuf, 0, 10, 0);

    if (headerRead === 10 && headerBuf.toString('ascii', 0, 3) === 'ID3') {
      const ver = headerBuf[3];
      const tagSize = ((headerBuf[6] & 0x7f) << 21) |
                      ((headerBuf[7] & 0x7f) << 14) |
                      ((headerBuf[8] & 0x7f) << 7) |
                      (headerBuf[9] & 0x7f);

      const maxRead = Math.min(tagSize, 2 * 1024 * 1024);
      if (maxRead > 10) {
        const tagBuf = Buffer.alloc(maxRead);
        const bytesRead = fs.readSync(fd, tagBuf, 0, maxRead, 10);

        let offset = 0;
        while (offset + 10 <= bytesRead) {
          const frameId = tagBuf.toString('ascii', offset, offset + 4);
          if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

          let frameSize = 0;
          if (ver === 4) {
            frameSize = ((tagBuf[offset + 4] & 0x7f) << 21) |
                        ((tagBuf[offset + 5] & 0x7f) << 14) |
                        ((tagBuf[offset + 6] & 0x7f) << 7) |
                        (tagBuf[offset + 7] & 0x7f);
          } else {
            frameSize = tagBuf.readUInt32BE(offset + 4);
          }

          if (frameSize <= 0 || offset + 10 + frameSize > bytesRead) break;
          const frameData = tagBuf.subarray(offset + 10, offset + 10 + frameSize);

          if (frameId === 'TIT2') {
            const t = decodeId3Text(frameData);
            if (t) title = t;
          } else if (frameId === 'TPE1') {
            const a = decodeId3Text(frameData);
            if (a) artist = a;
          } else if (frameId === 'APIC' && !artworkUrl && frameSize < 1.5 * 1024 * 1024) {
            try {
              const enc = frameData[0];
              let pos = 1;
              while (pos < frameData.length && frameData[pos] !== 0) pos++;
              const mime = frameData.toString('ascii', 1, pos) || 'image/jpeg';
              pos++;
              if (pos < frameData.length) {
                pos++; // skip picture type byte
                if (enc === 1 || enc === 2) {
                  while (pos < frameData.length - 1 && !(frameData[pos] === 0 && frameData[pos + 1] === 0)) pos += 2;
                  pos += 2;
                } else {
                  while (pos < frameData.length && frameData[pos] !== 0) pos++;
                  pos++;
                }
                if (pos < frameData.length) {
                  const imgBuf = frameData.subarray(pos);
                  if (imgBuf.length >= 16) {
                    const imgExt = detectImageExtension(imgBuf, mime);
                    const coverDir = getCoverCacheDir();
                    const coverFileName = `${hash}${imgExt}`;
                    const coverFilePath = path.join(coverDir, coverFileName);
                    if (!fs.existsSync(coverFilePath)) {
                      fs.writeFileSync(coverFilePath, imgBuf);
                    }
                    artworkUrl = `pulse-audio://cover/${coverFileName}`;
                  }
                }
              }
            } catch (e) {}
          }

          offset += 10 + frameSize;
        }
      }
    }
  } catch (e) {
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (e) {}
    }
  }

  return {
    id: 'local_' + hash,
    source: 'local',
    title: title || baseName,
    artist: artist || 'Локальный трек',
    filePath: resolvedPath,
    durationMs: 0,
    artworkUrl,
    permalinkUrl: '',
    playbackCount: 0,
    likesCount: 0,
    transcodings: []
  };
}

function findDownloadedTrackFile(track) {
  if (!track) return null;
  const downloadDir = getDownloadDir();
  const safeArtist = sanitizeFilename(track.artist || 'Unknown');
  const safeTitle = sanitizeFilename(track.title || 'Untitled');
  const directPath = path.join(downloadDir, `${safeArtist} - ${safeTitle}.mp3`);
  try {
    if (fs.existsSync(directPath)) {
      const stat = fs.statSync(directPath);
      if (stat.size >= 10240) return directPath;
    }
  } catch (e) {}

  try {
    if (fs.existsSync(downloadDir)) {
      const files = fs.readdirSync(downloadDir);
      const targetBase = `${safeArtist} - ${safeTitle}`.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      if (targetBase.length > 0) {
        for (const file of files) {
          if (file.toLowerCase().endsWith('.mp3')) {
            const fileBase = file.slice(0, -4).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
            if (fileBase === targetBase) {
              const full = path.join(downloadDir, file);
              const stat = fs.statSync(full);
              if (stat.size >= 10240) return full;
            }
          }
        }
      }
    }
  } catch (e) {}
  return null;
}

module.exports = {
  registerAllowedAudioFile,
  registerAllowedFromTrackList,
  loadAllowedAudioPathsFromBackups,
  isAllowedAudioPath,
  parseAudioFile,
  findDownloadedTrackFile
};
