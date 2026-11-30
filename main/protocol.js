const { protocol } = require('electron');
const { Readable } = require('stream');
const path = require('path');
const fs = require('fs');
const { AUDIO_MIME_TYPES, getCoverCacheDir, isPathInsideDir } = require('./config');
const { isAllowedAudioPath } = require('./audioFiles');

function registerPulseAudioScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'pulse-audio',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
        bypassCSP: false
      }
    }
  ]);
}

function buildLocalCorsHeaders(request) {
  const origin = request.headers.get('origin');
  if (origin === 'null' || origin === 'file://') {
    return {
      'Access-Control-Allow-Origin': origin,
      'Vary': 'Origin'
    };
  }
  return {};
}

function parseByteRange(rangeHeader, fileSize) {
  const match = String(rangeHeader).trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) return null;
  const [, startStr, endStr] = match;
  if (startStr === '' && endStr === '') return null;

  let start;
  let end;
  if (startStr === '') {
    // Suffix range: bytes=-N
    const suffixLen = parseInt(endStr, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, fileSize - suffixLen);
    end = fileSize - 1;
  } else {
    start = parseInt(startStr, 10);
    end = endStr ? Math.min(parseInt(endStr, 10), fileSize - 1) : fileSize - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || start > end) {
    return null;
  }
  return { start, end };
}

function setupPulseAudioProtocol() {
  protocol.handle('pulse-audio', async (request) => {
    try {
      const corsHeaders = buildLocalCorsHeaders(request);

      if (request.url.startsWith('pulse-audio://cover/')) {
        const coverFile = decodeURIComponent(request.url.replace(/^pulse-audio:\/\/cover\/?/i, ''));
        const safeName = path.basename(coverFile);
        const coverDir = getCoverCacheDir();
        const coverPath = path.resolve(coverDir, safeName);

        if (!isPathInsideDir(coverPath, coverDir) || !fs.existsSync(coverPath)) {
          return new Response('Not Found', { status: 404 });
        }
        const stat = fs.statSync(coverPath);
        if (!stat.isFile()) {
          return new Response('Forbidden', { status: 403 });
        }
        const ext = path.extname(coverPath).toLowerCase();
        const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
        const stream = fs.createReadStream(coverPath);
        return new Response(Readable.toWeb(stream), {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Cache-Control': 'public, max-age=31536000',
            ...corsHeaders
          }
        });
      }

      let rawPath = request.url.replace(/^pulse-audio:\/\/(?:stream)?\/?/i, '');
      let filePath = decodeURIComponent(rawPath);
      if (process.platform === 'win32' && filePath.startsWith('/')) {
        filePath = filePath.slice(1);
      }
      filePath = path.resolve(path.normalize(filePath));

      if (!isAllowedAudioPath(filePath)) {
        console.warn('[PULSE-AUDIO] Отказано в доступе к файлу:', filePath);
        return new Response('Forbidden', { status: 403 });
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = AUDIO_MIME_TYPES[ext] || 'audio/mpeg';
      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const rangeHeader = request.headers.get('range');

      if (fileSize === 0) {
        if (rangeHeader) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: {
              'Content-Range': 'bytes */0',
              ...corsHeaders
            }
          });
        }
        return new Response('', {
          status: 200,
          headers: {
            'Content-Length': '0',
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            ...corsHeaders
          }
        });
      }

      if (rangeHeader) {
        const parsedRange = parseByteRange(rangeHeader, fileSize);
        if (!parsedRange) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: {
              'Content-Range': `bytes */${fileSize}`,
              ...corsHeaders
            }
          });
        }

        const { start, end } = parsedRange;
        const chunkSize = (end - start) + 1;
        const stream = fs.createReadStream(filePath, { start, end });
        return new Response(Readable.toWeb(stream), {
          status: 206,
          statusText: 'Partial Content',
          headers: {
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Type': contentType,
            ...corsHeaders
          }
        });
      }

      const stream = fs.createReadStream(filePath);
      return new Response(Readable.toWeb(stream), {
        status: 200,
        statusText: 'OK',
        headers: {
          'Content-Length': String(fileSize),
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
          ...corsHeaders
        }
      });
    } catch (e) {
      console.error('[PULSE-AUDIO] Ошибка обработки:', e);
      return new Response('Internal Server Error', { status: 500 });
    }
  });
}

module.exports = {
  registerPulseAudioScheme,
  setupPulseAudioProtocol
};
