// Pulse Player - Shared Sanitization, Formatting & Collection Helpers
(() => {
  function stripBloatedArtwork(val) {
    if (!val) return val;
    if (Array.isArray(val)) {
      return val.map(stripBloatedArtwork);
    }
    if (typeof val === 'object') {
      if (typeof val.artworkUrl === 'string' && val.artworkUrl.startsWith('data:image/') && val.artworkUrl.length > 500) {
        val.artworkUrl = '';
      }
      if (Array.isArray(val.tracks)) {
        val.tracks = val.tracks.map(stripBloatedArtwork);
      }
      if (val.track && typeof val.track === 'object') {
        stripBloatedArtwork(val.track);
      }
    }
    return val;
  }

  function safeParseLS(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      if (!v) return fallback;
      const parsed = JSON.parse(v);
      return stripBloatedArtwork(parsed);
    } catch (e) {
      console.warn(`[LS] Failed parsing ${key}:`, e.message);
      return fallback;
    }
  }

  function esc(str) {
    if (str === undefined || str === null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatPlural(count, one, few, many) {
    const n = Math.abs(count) % 100;
    const n1 = n % 10;
    if (n > 10 && n < 20) return `${count} ${many}`;
    if (n1 > 1 && n1 < 5) return `${count} ${few}`;
    if (n1 === 1) return `${count} ${one}`;
    return `${count} ${many}`;
  }

  function safeUrl(url) {
    if (!url) return '';
    const clean = String(url).replace(/[\r\n\0]/g, '').trim();
    if (!/^(https?:\/\/|data:image\/(?:png|jpeg|jpg|webp|gif);base64,|pulse-audio:\/\/|file:\/\/)/i.test(clean)) {
      return '';
    }
    return clean
      .replace(/"/g, '%22')
      .replace(/'/g, '%27')
      .replace(/</g, '%3C')
      .replace(/>/g, '%3E')
      .replace(/`/g, '%60');
  }

  function safeCssUrl(url) {
    const safe = safeUrl(url);
    if (!safe) return '';
    return safe
      .replace(/\(/g, '%28')
      .replace(/\)/g, '%29')
      .replace(/\\/g, '%5C');
  }

  function formatTime(sec) {
    if (isNaN(sec) || sec === null || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  function formatMs(ms) {
    return formatTime(Math.floor((ms || 0) / 1000));
  }

  function formatNumber(num) {
    if (!num) return '0';
    if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return String(num);
  }

  function normalizeTrackKey(artist, title) {
    const safeArtist = (artist || '').replace(/[\\/:*?"<>|]/g, '_').substring(0, 100);
    const safeTitle = (title || '').replace(/[\\/:*?"<>|]/g, '_').substring(0, 100);
    return `${safeArtist} - ${safeTitle}`.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  }

  function fisherYatesShuffle(array) {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  const COMMON_STOP_WORDS = new Set([
    'feat', 'ft', 'prod', 'by', 'remix', 'edit', 'vip', 'mix', 'bootleg',
    'official', 'video', 'audio', 'track', 'music', 'slowed', 'reverb',
    'sped', 'up', 'bass', 'boosted', 'sound', 'records', 'tape', 'leak',
    'without', 'lyrics', 'ost', 'version', 'free', 'type', 'beat', 'instrumental',
    'без', 'цензуры', 'ремикс', 'микс', 'слив', 'трек'
  ]);

  function extractTrackKeywords(track) {
    if (!track) return new Set();
    const keywords = new Set();
    const text = ((track.artist || '') + ' ' + (track.title || '')).toLowerCase();
    const tokens = text.match(/[\p{L}\p{N}]{2,}/gu) || [];
    for (const tok of tokens) {
      if (!COMMON_STOP_WORDS.has(tok) && tok.length >= 2) {
        keywords.add(tok);
      }
    }
    if (track.title && /[-—]/.test(track.title)) {
      const prefix = track.title.split(/[-—]/)[0].trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      if (prefix.length >= 2 && !COMMON_STOP_WORDS.has(prefix)) {
        keywords.add(prefix);
      }
    }
    return keywords;
  }

  function canonicalArtist(track) {
    if (!track) return 'unknown';
    const raw = track.artist || '';
    let titleArtist = '';
    if (track.title && /[-—]/.test(track.title)) {
      const parts = track.title.split(/[-—]/);
      if (parts[0] && parts[0].trim().length >= 2) {
        titleArtist = parts[0].trim().toLowerCase();
      }
    }
    const cleanRaw = raw.toLowerCase().replace(/\s*\(.*\)/g, '').replace(/@/g, '').trim();
    return cleanRaw || titleArtist || 'unknown';
  }

  window.PulseHelpers = {
    stripBloatedArtwork,
    safeParseLS,
    esc,
    escapeHtml: esc,
    formatPlural,
    safeUrl,
    safeCssUrl,
    formatTime,
    formatMs,
    formatNumber,
    normalizeTrackKey,
    fisherYatesShuffle,
    extractTrackKeywords,
    canonicalArtist
  };
})();
