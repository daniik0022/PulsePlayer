const { fetchUrl } = require('./providers');

function sanitizeForLyrics(str) {
  if (!str) return '';
  return str
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\b(official\s*(music\s*video|audio|video|track)?|prod(\.|ucer)?(\s*by)?|feat(\.)?|ft(\.)?|w\/|remix|slowed(\s*\+\s*reverb)?|sped\s*up|bass\s*boosted|edit|records|topic)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isLooseMatch(actual, expected) {
  if (!actual || !expected) return false;
  const a = actual.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const b = expected.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (a.length === 0 || b.length === 0) return false;
  return a.includes(b) || b.includes(a);
}

async function searchLrclibStructured(artistName, trackName) {
  if (!trackName || trackName.length < 1) return null;
  try {
    let url = `https://lrclib.net/api/search?track_name=${encodeURIComponent(trackName)}`;
    if (artistName && artistName.length > 1) {
      url += `&artist_name=${encodeURIComponent(artistName)}`;
    }
    const raw = await fetchUrl(url, { 'User-Agent': 'PulsePlayer/1.0' });
    const list = JSON.parse(raw);
    if (Array.isArray(list) && list.length > 0) {
      const valid = artistName
        ? list.filter(item => isLooseMatch(item.artistName, artistName) && isLooseMatch(item.trackName, trackName))
        : list.filter(item => isLooseMatch(item.trackName, trackName));

      if (valid.length > 0) {
        const match = valid.find(l => l.syncedLyrics) || valid.find(l => l.plainLyrics) || valid[0];
        if (match.syncedLyrics || match.plainLyrics) {
          return {
            syncedLyrics: match.syncedLyrics || null,
            plainLyrics: match.plainLyrics || null,
            instrumental: !!match.instrumental,
            artist: match.artistName,
            track: match.trackName,
            source: match.syncedLyrics ? `Караоке (${match.artistName})` : `LRCLIB (${match.artistName})`
          };
        }
      }
    }
  } catch (e) {}
  return null;
}

async function searchLrclibFuzzy(query, expectedArtist, expectedTitle) {
  if (!query || query.length < 2) return null;
  try {
    const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`;
    const raw = await fetchUrl(searchUrl, { 'User-Agent': 'PulsePlayer/1.0' });
    const list = JSON.parse(raw);
    if (Array.isArray(list) && list.length > 0) {
      const valid = list.filter(item => {
        const artistOk = expectedArtist ? isLooseMatch(item.artistName, expectedArtist) : true;
        const titleOk = expectedTitle ? isLooseMatch(item.trackName, expectedTitle) : true;
        return artistOk && titleOk;
      });

      if (valid.length > 0) {
        const match = valid.find(l => l.syncedLyrics) || valid.find(l => l.plainLyrics) || valid[0];
        if (match.syncedLyrics || match.plainLyrics) {
          return {
            syncedLyrics: match.syncedLyrics || null,
            plainLyrics: match.plainLyrics || null,
            instrumental: !!match.instrumental,
            artist: match.artistName,
            track: match.trackName,
            source: match.syncedLyrics ? `Караоке (${match.artistName})` : `LRCLIB (${match.artistName})`
          };
        }
      }
    }
  } catch (e) {}
  return null;
}

async function searchLyricsManual(query) {
  if (!query || typeof query !== 'string') return null;
  const rawQ = query.trim();
  const cleaned = sanitizeForLyrics(rawQ);
  const queriesToTry = [rawQ, cleaned].filter(q => q && q.length >= 2);
  const uniqueQueries = [...new Set(queriesToTry)];

  for (const q of uniqueQueries) {
    try {
      const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
      const raw = await fetchUrl(searchUrl, { 'User-Agent': 'PulsePlayer/1.0' });
      const list = JSON.parse(raw);
      if (Array.isArray(list) && list.length > 0) {
        const match = list.find(l => l.syncedLyrics) || list.find(l => l.plainLyrics) || list[0];
        if (match && (match.syncedLyrics || match.plainLyrics || match.instrumental)) {
          return {
            syncedLyrics: match.syncedLyrics || null,
            plainLyrics: match.plainLyrics || null,
            instrumental: !!match.instrumental,
            artist: match.artistName,
            track: match.trackName,
            source: match.syncedLyrics ? `LRCLIB (Синхронизирован)` : (match.plainLyrics ? `LRCLIB (Обычный текст)` : `LRCLIB`)
          };
        }
      }
    } catch (e) {}
  }
  return null;
}

async function fetchLyrics(track) {
  const rawTitle = track.title || '';
  const rawArtist = track.artist || '';

  const cleanArt = sanitizeForLyrics(rawArtist);
  const cleanTit = sanitizeForLyrics(rawTitle);

  let partArt = '';
  let partTit = '';
  if (rawTitle.includes(' - ')) {
    const parts = rawTitle.split(' - ');
    partArt = sanitizeForLyrics(parts[0]);
    partTit = sanitizeForLyrics(parts.slice(1).join(' '));
  }

  const candidatePairs = [];
  if (partArt && partTit) {
    candidatePairs.push({ artist: partArt, title: partTit });
    candidatePairs.push({ artist: cleanArt, title: partTit });
  }
  if (cleanArt && cleanTit) {
    candidatePairs.push({ artist: cleanArt, title: cleanTit });
  }

  for (const pair of candidatePairs) {
    const res = await searchLrclibStructured(pair.artist, pair.title);
    if (res) return res;
  }

  for (const pair of candidatePairs) {
    const q = `${pair.artist} ${pair.title}`.trim();
    const res = await searchLrclibFuzzy(q, pair.artist, pair.title);
    if (res) return res;
  }

  for (const pair of candidatePairs) {
    try {
      const ovhUrl = `https://api.lyrics.ovh/v1/${encodeURIComponent(pair.artist)}/${encodeURIComponent(pair.title)}`;
      const raw = await fetchUrl(ovhUrl);
      const res = JSON.parse(raw);
      if (res.lyrics) {
        return {
          syncedLyrics: null,
          plainLyrics: res.lyrics.trim(),
          instrumental: false,
          artist: pair.artist,
          track: pair.title,
          source: `Lyrics.ovh (${pair.artist})`
        };
      }
    } catch (e) {}
  }

  return {
    syncedLyrics: null,
    plainLyrics: null,
    instrumental: false,
    source: null
  };
}

module.exports = {
  searchLyricsManual,
  fetchLyrics
};
