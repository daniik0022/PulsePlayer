const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const {
  validateId,
  validateNumericId,
  getClientIdCachePath,
  getDownloadDir,
  sanitizeFilename
} = require('./config');
const { isAllowedAudioPath } = require('./audioFiles');

let cachedClientId = process.env.SOUNDCLOUD_CLIENT_ID || null;
let lastClientFetchTime = cachedClientId ? Date.now() : 0;
let isYtDlpAvailable = false;

function getIsYtDlpAvailable() {
  return isYtDlpAvailable;
}

function checkYtDlp() {
  return new Promise((resolve) => {
    try {
      const p = spawn('yt-dlp', ['--version']);
      p.on('close', (code) => {
        isYtDlpAvailable = (code === 0);
        resolve(isYtDlpAvailable);
      });
      p.on('error', () => {
        isYtDlpAvailable = false;
        resolve(false);
      });
    } catch (e) {
      isYtDlpAvailable = false;
      resolve(false);
    }
  });
}

function fetchUrl(url, headers = {}, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    if (redirectsLeft <= 0) {
      return reject(new Error('Too many redirects'));
    }
    try {
      const parsedUrl = new URL(url);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        return reject(new Error('Unsupported URL protocol'));
      }
      const client = parsedUrl.protocol === 'https:' ? https : http;
      const options = {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: parsedUrl.pathname + parsedUrl.search,
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': '*/*',
          ...headers
        }
      };

      const req = client.request(options, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const nextUrl = new URL(res.headers.location, url).toString();
          res.resume();
          return resolve(fetchUrl(nextUrl, headers, redirectsLeft - 1));
        }
        let data = '';
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data.substring(0, 200)}`));
          }
        });
      });

      req.on('error', reject);
      req.setTimeout(12000, () => {
        req.destroy();
        reject(new Error('Request timeout'));
      });
      req.end();
    } catch (e) {
      reject(e);
    }
  });
}

async function getSoundCloudClientId() {
  const now = Date.now();
  if (cachedClientId && (now - lastClientFetchTime < 1000 * 60 * 60 * 12)) {
    return cachedClientId;
  }

  let staleDiskClientId = null;
  const cacheFile = getClientIdCachePath();
  try {
    if (fs.existsSync(cacheFile)) {
      const diskData = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (diskData && typeof diskData.clientId === 'string' && /^[a-zA-Z0-9]{16,64}$/.test(diskData.clientId)) {
        staleDiskClientId = diskData.clientId;
        if (now - diskData.fetchedAt < 1000 * 60 * 60 * 12) {
          cachedClientId = diskData.clientId;
          lastClientFetchTime = diskData.fetchedAt;
          return cachedClientId;
        }
      }
    }
  } catch (e) {
    console.warn('[SC] Cache read failed:', e.message);
  }

  try {
    const html = await fetchUrl('https://soundcloud.com');
    const matches = [...html.matchAll(/<script[^>]+src="([^">]+assets\/[^">]+\.js)"/g)];
    const scriptUrls = matches.map(m => m[1]);

    const maxCheck = Math.min(7, scriptUrls.length);
    for (let i = scriptUrls.length - 1; i >= scriptUrls.length - maxCheck; i--) {
      try {
        const js = await fetchUrl(scriptUrls[i]);
        const m = js.match(/client_id[:=]"([a-zA-Z0-9]{32})"/);
        if (m && m[1]) {
          cachedClientId = m[1];
          lastClientFetchTime = now;
          try {
            fs.writeFileSync(cacheFile, JSON.stringify({ clientId: cachedClientId, fetchedAt: now }), 'utf8');
          } catch (e) {}
          return cachedClientId;
        }
      } catch (err) {}
    }
  } catch (err) {
    console.error('[SC] Failed to scrape dynamic client_id:', err.message);
  }

  if (staleDiskClientId) {
    cachedClientId = staleDiskClientId;
    return cachedClientId;
  }
  if (cachedClientId) {
    return cachedClientId;
  }
  throw new Error('Не удалось получить SoundCloud client_id');
}

function mapTrackData(t) {
  let artwork = t.artwork_url || (t.user && t.user.avatar_url) || '';
  if (artwork) {
    artwork = artwork.replace('-large.', '-t500x500.');
  }
  return {
    id: String(t.id),
    source: 'soundcloud',
    title: t.title || 'Untitled',
    artist: (t.user && t.user.username) || 'Unknown Artist',
    artistId: t.user ? t.user.id : null,
    artistAvatar: (t.user && t.user.avatar_url) ? t.user.avatar_url.replace('-large.', '-t500x500.') : '',
    artistUrl: (t.user && t.user.permalink_url) || '',
    durationMs: t.duration || 0,
    artworkUrl: artwork,
    waveformUrl: t.waveform_url || '',
    permalinkUrl: t.permalink_url || '',
    playbackCount: t.playback_count || 0,
    likesCount: t.likes_count || 0,
    transcodings: (t.media && t.media.transcodings) || []
  };
}

function mapAlbumData(alb, fallbackAvatar = '') {
  let art = alb.artwork_url || '';
  if (art) art = art.replace('-large.', '-t500x500.');
  const mappedTracks = (alb.tracks || []).filter(t => t.title).map(mapTrackData);
  let releaseYear = '';
  if (alb.release_date) {
    releaseYear = String(new Date(alb.release_date).getFullYear());
  } else if (alb.display_date) {
    releaseYear = String(new Date(alb.display_date).getFullYear());
  } else if (alb.created_at) {
    releaseYear = String(new Date(alb.created_at).getFullYear());
  }

  return {
    id: String(alb.id),
    title: alb.title || 'Untitled Album',
    artworkUrl: art || fallbackAvatar,
    trackCount: alb.track_count || mappedTracks.length,
    releaseYear,
    permalinkUrl: alb.permalink_url || '',
    description: alb.description || '',
    likesCount: alb.likes_count || 0,
    tracks: mappedTracks
  };
}

async function searchSoundCloud(query, limit = 25, offset = 0) {
  const cid = await getSoundCloudClientId();
  const safeLimit = Math.min(Math.max(1, Number(limit) || 25), 50);
  const safeOffset = Math.max(0, Number(offset) || 0);
  const searchUrl = `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(cid)}&limit=${safeLimit}&offset=${safeOffset}`;
  const raw = await fetchUrl(searchUrl, { 'Referer': 'https://soundcloud.com/' });
  const data = JSON.parse(raw);
  const tracks = (data.collection || []).map(mapTrackData);
  const hasMore = Boolean(data.next_href) && tracks.length >= safeLimit;
  return {
    tracks,
    hasMore,
    total: data.total_results || 0,
    offset: safeOffset,
    limit: safeLimit
  };
}

async function searchSoundCloudArtists(query, limit = 25, offset = 0) {
  const cid = await getSoundCloudClientId();
  const safeLimit = Math.min(Math.max(1, Number(limit) || 25), 50);
  const safeOffset = Math.max(0, Number(offset) || 0);
  const searchUrl = `https://api-v2.soundcloud.com/search/users?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(cid)}&limit=${safeLimit}&offset=${safeOffset}`;
  const raw = await fetchUrl(searchUrl, { 'Referer': 'https://soundcloud.com/' });
  const data = JSON.parse(raw);
  const artists = (data.collection || []).map(u => ({
    id: String(u.id),
    username: u.username || 'Unknown Artist',
    fullName: u.full_name || '',
    avatarUrl: (u.avatar_url || '').replace('-large.', '-t500x500.'),
    city: u.city || '',
    country: u.country || '',
    followersCount: u.followers_count || 0,
    trackCount: u.track_count || 0,
    permalinkUrl: u.permalink_url || '',
    verified: Boolean(u.verified)
  }));
  const hasMore = Boolean(data.next_href) && artists.length >= safeLimit;
  return {
    artists,
    hasMore,
    total: data.total_results || 0,
    offset: safeOffset,
    limit: safeLimit
  };
}

async function getArtistProfile(artistId) {
  const safeId = validateNumericId(artistId);
  if (!safeId) {
    throw new Error('Недопустимый ID исполнителя');
  }
  const encodedId = encodeURIComponent(safeId);
  const cid = encodeURIComponent(await getSoundCloudClientId());
  const userUrl = `https://api-v2.soundcloud.com/users/${encodedId}?client_id=${cid}`;
  const tracksUrl = `https://api-v2.soundcloud.com/users/${encodedId}/tracks?client_id=${cid}&limit=50`;
  const albumsUrl = `https://api-v2.soundcloud.com/users/${encodedId}/albums?client_id=${cid}&limit=25`;
  const playlistsUrl = `https://api-v2.soundcloud.com/users/${encodedId}/playlists_without_albums?client_id=${cid}&limit=25`;

  const [rawUser, rawTracks, rawAlbums, rawPlaylists] = await Promise.all([
    fetchUrl(userUrl, { 'Referer': 'https://soundcloud.com/' }),
    fetchUrl(tracksUrl, { 'Referer': 'https://soundcloud.com/' }).catch(() => '{"collection":[]}'),
    fetchUrl(albumsUrl, { 'Referer': 'https://soundcloud.com/' }).catch(() => '{"collection":[]}'),
    fetchUrl(playlistsUrl, { 'Referer': 'https://soundcloud.com/' }).catch(() => '{"collection":[]}')
  ]);

  const user = JSON.parse(rawUser);
  const tracksData = JSON.parse(rawTracks);
  const albumsData = JSON.parse(rawAlbums);
  const playlistsData = JSON.parse(rawPlaylists);

  let avatar = user.avatar_url || '';
  if (avatar) avatar = avatar.replace('-large.', '-t500x500.');

  let banner = '';
  if (user.visuals && user.visuals.visuals && user.visuals.visuals.length > 0) {
    banner = user.visuals.visuals[0].visual_url || '';
  }

  return {
    artist: {
      id: user.id,
      username: user.username,
      fullName: user.full_name || '',
      avatarUrl: avatar,
      bannerUrl: banner,
      city: user.city || '',
      country: user.country_code || '',
      followersCount: user.followers_count || 0,
      trackCount: user.track_count || 0,
      playlistCount: user.playlist_count || 0,
      likesCount: user.likes_count || 0,
      description: user.description || '',
      permalinkUrl: user.permalink_url || '',
      verified: !!user.verified
    },
    tracks: (tracksData.collection || []).map(mapTrackData),
    albums: (albumsData.collection || []).map(a => mapAlbumData(a, avatar)),
    playlists: (playlistsData.collection || []).map(p => mapAlbumData(p, avatar))
  };
}

async function getRelatedTracks(trackId, limit = 25) {
  const safeId = validateNumericId(trackId);
  if (!safeId) return [];
  const encodedId = encodeURIComponent(safeId);
  const safeLimit = Math.min(Math.max(1, Number(limit) || 25), 50);
  const cid = encodeURIComponent(await getSoundCloudClientId());
  try {
    const url = `https://api-v2.soundcloud.com/tracks/${encodedId}/related?client_id=${cid}&limit=${safeLimit}`;
    const raw = await fetchUrl(url, { 'Referer': 'https://soundcloud.com/' });
    const data = JSON.parse(raw);
    const collection = Array.isArray(data.collection) ? data.collection : [];
    return collection.filter(t => t && t.title).map(mapTrackData);
  } catch (err) {
    try {
      const stationUrl = `https://api-v2.soundcloud.com/stations/soundcloud:track:${encodedId}/tracks?client_id=${cid}&limit=${safeLimit}`;
      const rawStation = await fetchUrl(stationUrl, { 'Referer': 'https://soundcloud.com/' });
      const dataStation = JSON.parse(rawStation);
      const collection = Array.isArray(dataStation.collection) ? dataStation.collection : [];
      return collection.filter(t => t && t.title).map(mapTrackData);
    } catch (e2) {
      console.warn(`[WAVE] Related tracks fetch failed for track ${safeId}:`, err.message);
      return [];
    }
  }
}

function isAllowedSoundCloudApiUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;
    return parsed.hostname === 'api-v2.soundcloud.com' || parsed.hostname === 'api.soundcloud.com';
  } catch (e) {
    return false;
  }
}

async function resolveSoundCloudStream(track) {
  const cid = await getSoundCloudClientId();
  let tc = Array.isArray(track.transcodings) ? track.transcodings : [];
  const safeTrackId = validateNumericId(track.id);

  if (!tc.length && safeTrackId) {
    try {
      const trackRaw = await fetchUrl(
        `https://api-v2.soundcloud.com/tracks/${encodeURIComponent(safeTrackId)}?client_id=${encodeURIComponent(cid)}`,
        { 'Referer': 'https://soundcloud.com/' }
      );
      const parsed = JSON.parse(trackRaw);
      if (parsed.media && Array.isArray(parsed.media.transcodings)) {
        tc = parsed.media.transcodings;
        track.transcodings = tc;
      }
    } catch (e) {
      console.warn('[SC] Failed to re-fetch track transcodings:', e.message);
    }
  }

  if (!tc.length) {
    throw new Error('У трека отсутствуют потоки транскодинга');
  }

  const target = tc.find(t => t && t.format && t.format.protocol === 'progressive')
    || tc.find(t => t && t.format && t.format.protocol === 'hls')
    || tc[0];

  if (!target || typeof target.url !== 'string' || !isAllowedSoundCloudApiUrl(target.url)) {
    throw new Error('Недопустимый URL транскодинга SoundCloud');
  }

  const reqUrl = new URL(target.url);
  reqUrl.searchParams.set('client_id', cid);
  const raw = await fetchUrl(reqUrl.toString(), { 'Referer': 'https://soundcloud.com/' });
  const json = JSON.parse(raw);

  return {
    streamUrl: json.url,
    protocol: target.format ? target.format.protocol : 'hls',
    mimeType: target.format ? target.format.mime_type : 'audio/mpeg'
  };
}

async function searchYouTube(query, limit = 25, offset = 0) {
  if (!isYtDlpAvailable) return { tracks: [], hasMore: false, total: 0, offset, limit };
  const safeLimit = Math.min(Math.max(1, Number(limit) || 25), 50);
  const safeOffset = Math.max(0, Number(offset) || 0);
  const maxFetch = safeOffset + safeLimit;

  return new Promise((resolve) => {
    const proc = spawn('yt-dlp', [
      `ytsearch${maxFetch}:${query}`,
      '--flat-playlist',
      '--dump-single-json',
      '--no-warnings'
    ]);

    let stdout = '';
    proc.stdout.on('data', chunk => { stdout += chunk; });
    proc.on('close', (code) => {
      if (code !== 0 || !stdout.trim()) {
        return resolve({ tracks: [], hasMore: false, total: 0, offset: safeOffset, limit: safeLimit });
      }
      try {
        const parsed = JSON.parse(stdout);
        const allResults = (parsed.entries || []).map(e => ({
          id: String(e.id),
          source: 'youtube',
          title: e.title || 'Untitled',
          artist: e.uploader || e.channel || 'YouTube',
          artistId: null,
          artistAvatar: '',
          durationMs: (e.duration || 0) * 1000,
          artworkUrl: (e.thumbnails && e.thumbnails.length) ? e.thumbnails[e.thumbnails.length - 1].url : '',
          permalinkUrl: (e.webpage_url && /^https?:\/\//i.test(e.webpage_url)) ? e.webpage_url : (e.id ? `https://www.youtube.com/watch?v=${e.id}` : (e.url || '')),
          playbackCount: e.view_count || 0,
          likesCount: 0,
          transcodings: []
        }));
        const sliced = allResults.slice(safeOffset, safeOffset + safeLimit);
        const hasMore = allResults.length >= maxFetch;
        resolve({
          tracks: sliced,
          hasMore,
          total: allResults.length,
          offset: safeOffset,
          limit: safeLimit
        });
      } catch (err) {
        resolve({ tracks: [], hasMore: false, total: 0, offset: safeOffset, limit: safeLimit });
      }
    });
    proc.on('error', () => resolve({ tracks: [], hasMore: false, total: 0, offset: safeOffset, limit: safeLimit }));
  });
}

async function resolveYouTubeStream(track) {
  if (!isYtDlpAvailable) {
    throw new Error('yt-dlp не установлен в системе (добавьте yt-dlp в PATH)');
  }
  let targetUrl = track.permalinkUrl;
  if (!targetUrl || !/^https?:\/\/(?:[a-zA-Z0-9-]+\.)*(?:youtube\.com|youtu\.be)\//i.test(targetUrl)) {
    const safeId = validateId(track.id);
    if (safeId) {
      targetUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(safeId)}`;
    } else {
      throw new Error('Недопустимый URL YouTube');
    }
  }
  return new Promise((resolve, reject) => {
    const proc = spawn('yt-dlp', [
      '-f', 'bestaudio',
      '-g',
      targetUrl
    ]);

    let stdout = '';
    proc.stdout.on('data', chunk => { stdout += chunk; });
    proc.on('close', (code) => {
      if (code === 0 && stdout.trim()) {
        const streamUrl = stdout.trim().split(/\r?\n/)[0];
        resolve({
          streamUrl,
          protocol: 'progressive',
          mimeType: 'audio/webm'
        });
      } else {
        reject(new Error('Не удалось извлечь поток с YouTube'));
      }
    });
    proc.on('error', (err) => reject(new Error('yt-dlp не найден: ' + err.message)));
  });
}

function closeStreamAndUnlink(stream, filePath, done) {
  if (!stream || stream.closed) {
    fs.unlink(filePath, () => done());
    return;
  }
  let finished = false;
  let timer = null;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (timer) clearTimeout(timer);
    fs.unlink(filePath, () => done());
  };
  stream.once('close', finish);
  try {
    stream.destroy();
  } catch (e) {
    finish();
    return;
  }
  timer = setTimeout(finish, 250);
  if (typeof timer.unref === 'function') timer.unref();
}

function downloadHttpFile(initialUrl, destPath, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let activeReq = null;
    let activeFile = null;

    function fail(err) {
      if (settled) return;
      settled = true;
      if (activeReq && !activeReq.destroyed) {
        try { activeReq.destroy(); } catch (e) {}
      }
      const fileToClose = activeFile;
      activeFile = null;
      closeStreamAndUnlink(fileToClose, destPath, () => reject(err));
    }

    function attempt(url, redirectsLeft) {
      if (settled) return;
      if (redirectsLeft <= 0) {
        return fail(new Error('Слишком много редиректов при скачивании аудио'));
      }
      try {
        const parsedUrl = new URL(url);
        if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
          return fail(new Error('Неподдерживаемый протокол'));
        }
        const client = parsedUrl.protocol === 'https:' ? https : http;
        const options = {
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
          path: parsedUrl.pathname + parsedUrl.search,
          method: 'GET',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': '*/*'
          }
        };

        const req = client.request(options, (res) => {
          if (settled) {
            res.resume();
            return;
          }
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            const nextUrl = new URL(res.headers.location, url).toString();
            res.resume();
            return attempt(nextUrl, redirectsLeft - 1);
          }

          if (res.statusCode !== 200) {
            res.resume();
            return fail(new Error(`CDN вернул HTTP статус ${res.statusCode}`));
          }

          const ct = (res.headers['content-type'] || '').toLowerCase();
          if (ct.includes('text/html')) {
            res.resume();
            return fail(new Error('CDN отдал HTML-страницу вместо аудиофайла'));
          }

          const file = fs.createWriteStream(destPath);
          activeFile = file;
          res.pipe(file);

          res.on('error', (err) => {
            res.unpipe(file);
            fail(err);
          });

          res.on('aborted', () => {
            res.unpipe(file);
            fail(new Error('Соединение прервано при скачивании аудио'));
          });

          file.on('finish', () => {
            file.close(() => {
              if (activeFile === file) activeFile = null;
              if (settled) return;
              try {
                const stat = fs.statSync(destPath);
                if (stat.size < 10240) {
                  return fail(new Error(`Файл повреждён (размер ${stat.size} байт)`));
                }
                settled = true;
                resolve();
              } catch (e) {
                fail(e);
              }
            });
          });

          file.on('error', (err) => {
            res.unpipe(file);
            fail(err);
          });
        });

        activeReq = req;
        req.on('error', fail);
        req.setTimeout(30000, () => {
          fail(new Error('Таймаут скачивания аудиопотока'));
        });
        req.end();
      } catch (err) {
        fail(err);
      }
    }
    attempt(initialUrl, maxRedirects);
  });
}

function downloadWithYtDlp(url, destPath) {
  if (!isYtDlpAvailable) {
    return Promise.reject(new Error('yt-dlp не установлен в системе (добавьте yt-dlp в PATH)'));
  }
  const isAllowed = /^https?:\/\/(?:[a-zA-Z0-9-]+\.)*(?:youtube\.com|youtu\.be|soundcloud\.com|snd\.sc|googlevideo\.com)/i.test(url);
  if (!url || !isAllowed) {
    return Promise.reject(new Error('Недопустимый URL для yt-dlp'));
  }
  const cleanDest = destPath.replace(/\.part$/, '');
  const outTemplate = cleanDest.endsWith('.mp3') ? cleanDest.slice(0, -4) + '.%(ext)s' : cleanDest + '.%(ext)s';

  return new Promise((resolve, reject) => {
    const proc = spawn('yt-dlp', [
      '-x',
      '--audio-format', 'mp3',
      '--audio-quality', '0',
      '--no-warnings',
      '-o', outTemplate,
      url
    ]);
    let stderr = '';
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    proc.on('close', (code) => {
      if (code === 0) {
        try {
          if (fs.existsSync(cleanDest) && fs.statSync(cleanDest).size >= 10240) {
            resolve({ success: true, path: cleanDest });
          } else {
            if (fs.existsSync(cleanDest)) fs.unlinkSync(cleanDest);
            reject(new Error('yt-dlp создал повреждённый файл (< 10 KB)'));
          }
        } catch (e) {
          reject(e);
        }
      } else {
        if (fs.existsSync(cleanDest)) fs.unlinkSync(cleanDest);
        const errMsg = stderr.trim()
          ? (stderr.split('\n').filter(l => l.includes('ERROR:') || l.includes('Error')).pop() || stderr.slice(-300))
          : `код ${code}`;
        reject(new Error(`yt-dlp: ${errMsg.replace(/^ERROR:\s*/i, '').trim()}`));
      }
    });
    proc.on('error', (err) => {
      if (fs.existsSync(cleanDest)) fs.unlinkSync(cleanDest);
      reject(new Error(`Ошибка запуска yt-dlp: ${err.message}`));
    });
  });
}

async function downloadTrack(track) {
  const downloadDir = getDownloadDir();
  const safeArtist = sanitizeFilename(track.artist || 'Unknown');
  const safeTitle = sanitizeFilename(track.title || 'Untitled');
  const destPath = path.join(downloadDir, `${safeArtist} - ${safeTitle}.mp3`);
  const partPath = destPath + '.part';

  if (fs.existsSync(destPath)) {
    try {
      const stat = fs.statSync(destPath);
      if (stat.size >= 10240) {
        return { success: true, path: destPath, message: 'Файл уже загружен' };
      }
      fs.unlinkSync(destPath);
    } catch (e) {}
  }

  if (fs.existsSync(partPath)) {
    try { fs.unlinkSync(partPath); } catch (e) {}
  }

  if (track.source === 'local') {
    if (track.filePath && isAllowedAudioPath(track.filePath)) {
      return { success: true, path: path.resolve(track.filePath), message: 'Локальный файл уже сохранён на диске' };
    }
    return { success: false, message: 'Локальный файл не найден на диске' };
  }

  if (track.source === 'soundcloud') {
    try {
      const resolved = await resolveSoundCloudStream(track);
      if (!resolved.streamUrl || !/^https?:\/\//i.test(resolved.streamUrl)) {
        throw new Error('Недопустимый URL потока');
      }
      if (resolved.protocol === 'progressive') {
        await downloadHttpFile(resolved.streamUrl, partPath);
        fs.renameSync(partPath, destPath);
        return { success: true, path: destPath };
      } else {
        await new Promise((resolve, reject) => {
          const proc = spawn('ffmpeg', [
            '-y',
            '-i', resolved.streamUrl,
            '-c:a', 'libmp3lame',
            '-q:a', '2',
            partPath
          ]);
          proc.on('close', (code) => {
            if (code === 0) {
              try {
                const stat = fs.statSync(partPath);
                if (stat.size < 10240) {
                  fs.unlink(partPath, () => {});
                  return reject(new Error('Файл повреждён при записи ffmpeg'));
                }
                fs.renameSync(partPath, destPath);
                resolve({ success: true, path: destPath });
              } catch (e) {
                reject(e);
              }
            } else {
              fs.unlink(partPath, () => {});
              reject(new Error(`ffmpeg завершился с кодом ${code}`));
            }
          });
          proc.on('error', (err) => {
            fs.unlink(partPath, () => {});
            reject(err);
          });
        });
        return { success: true, path: destPath };
      }
    } catch (scErr) {
      console.warn('[SC Download] Поток SoundCloud не удалось обработать напрямую, фоллбэк на yt-dlp:', scErr.message);
      let targetUrl = track.permalinkUrl;
      if (!targetUrl || !/^https?:\/\/(?:[a-zA-Z0-9-]+\.)*(?:soundcloud\.com|snd\.sc)/i.test(targetUrl)) {
        const safeId = validateNumericId(track.id);
        targetUrl = safeId ? `https://api.soundcloud.com/tracks/${encodeURIComponent(safeId)}` : null;
      }
      if (!targetUrl) throw new Error('Не удалось определить адрес трека SoundCloud');
      await downloadWithYtDlp(targetUrl, destPath);
      return { success: true, path: destPath };
    }
  } else {
    let targetUrl = track.permalinkUrl;
    if (!targetUrl || !/^https?:\/\/(?:[a-zA-Z0-9-]+\.)*(?:youtube\.com|youtu\.be|soundcloud\.com)/i.test(targetUrl)) {
      const safeId = validateId(track.id);
      if (safeId) {
        targetUrl = (track.source === 'soundcloud' || /^\d+$/.test(safeId))
          ? `https://api.soundcloud.com/tracks/${encodeURIComponent(safeId)}`
          : `https://www.youtube.com/watch?v=${encodeURIComponent(safeId)}`;
      }
    }
    if (!targetUrl) throw new Error('Не удалось определить адрес трека');
    await downloadWithYtDlp(targetUrl, destPath);
    return { success: true, path: destPath };
  }
}

module.exports = {
  checkYtDlp,
  getIsYtDlpAvailable,
  fetchUrl,
  searchSoundCloud,
  searchSoundCloudArtists,
  getArtistProfile,
  getRelatedTracks,
  resolveSoundCloudStream,
  searchYouTube,
  resolveYouTubeStream,
  downloadTrack
};
