const { ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const {
  validateTrack,
  getUserDataDir,
  getDownloadDir
} = require('./config');
const {
  isAllowedAudioPath,
  parseAudioFile,
  findDownloadedTrackFile
} = require('./audioFiles');
const {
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
} = require('./providers');
const { searchLyricsManual, fetchLyrics } = require('./lyrics');

function readJsonBackup(fileName, fallback = []) {
  try {
    const filePath = path.join(getUserDataDir(), fileName);
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (e) {
    console.warn(`Failed to read ${fileName}:`, e.message);
  }
  return fallback;
}

function writeJsonBackupAtomic(fileName, data) {
  const filePath = path.join(getUserDataDir(), fileName);
  const tmpPath = filePath + '.tmp';
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function registerIpcHandlers({ getMainWindow, discordRpc, getLastFm }) {
  ipcMain.handle('search-tracks', async (_, { query, source, offset = 0, limit = 25 }) => {
    if (typeof query !== 'string' || !query.trim()) {
      return { tracks: [], hasMore: false, total: 0, offset: 0, limit: 25 };
    }
    if (source === 'youtube') return await searchYouTube(query, limit, offset);
    return await searchSoundCloud(query, limit, offset);
  });

  ipcMain.handle('search-artists', async (_, { query, offset = 0, limit = 25 }) => {
    if (typeof query !== 'string' || !query.trim()) {
      return { artists: [], hasMore: false, total: 0, offset: 0, limit: 25 };
    }
    return await searchSoundCloudArtists(query, limit, offset);
  });

  ipcMain.handle('get-artist-profile', async (_, artistId) => {
    return await getArtistProfile(artistId);
  });

  ipcMain.handle('get-related-tracks', async (_, trackId) => {
    return await getRelatedTracks(trackId);
  });

  ipcMain.handle('resolve-stream', async (_, track) => {
    const valid = validateTrack(track);
    if (!valid) throw new Error('Недопустимый объект трека');

    if (valid.source === 'local') {
      const p = valid.filePath || '';
      if (!isAllowedAudioPath(p)) {
        throw new Error('Недопустимый или неавторизованный путь к файлу');
      }
      const resolvedPath = path.resolve(p);
      return {
        streamUrl: `pulse-audio://stream/${encodeURIComponent(resolvedPath.replace(/\\/g, '/'))}`,
        protocol: 'progressive',
        mimeType: 'audio/mpeg',
        isLocal: true,
        localPath: resolvedPath
      };
    }

    const downloadedPath = findDownloadedTrackFile(valid);
    if (downloadedPath) {
      return {
        streamUrl: `pulse-audio://stream/${encodeURIComponent(downloadedPath.replace(/\\/g, '/'))}`,
        protocol: 'progressive',
        mimeType: 'audio/mpeg',
        isLocal: true,
        localPath: downloadedPath
      };
    }

    if (valid.source === 'youtube') return await resolveYouTubeStream(valid);
    return await resolveSoundCloudStream(valid);
  });

  ipcMain.handle('open-local-files', async () => {
    const win = getMainWindow();
    if (!win) return [];
    const res = await dialog.showOpenDialog(win, {
      title: 'Импорт аудиофайлов в PulsePlayer',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Аудиофайлы (*.mp3, *.wav, *.ogg, *.flac, *.m4a, *.aac)', extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'wma'] },
        { name: 'Все файлы', extensions: ['*'] }
      ]
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) return [];
    return res.filePaths.map(p => parseAudioFile(p, { register: true })).filter(Boolean);
  });

  ipcMain.handle('import-dropped-files', async (event, filePaths) => {
    const win = getMainWindow();
    if (!win || event.sender !== win.webContents) return [];
    if (!Array.isArray(filePaths)) return [];
    const safePaths = filePaths.filter(p => typeof p === 'string' && p.length > 0 && p.length <= 4096).slice(0, 500);
    return safePaths.map(p => parseAudioFile(p, { register: true })).filter(Boolean);
  });

  ipcMain.handle('get-local-tracks-backup', () => readJsonBackup('local_tracks.json', []));

  ipcMain.handle('save-local-tracks-backup', async (_, tracks) => {
    if (!Array.isArray(tracks)) return false;
    try {
      writeJsonBackupAtomic('local_tracks.json', tracks);
      return true;
    } catch (e) {
      console.warn('Failed to save local tracks backup:', e.message);
      return false;
    }
  });

  ipcMain.handle('download-track', async (_, track) => {
    const valid = validateTrack(track);
    if (!valid) throw new Error('Недопустимый объект трека');
    return await downloadTrack(valid);
  });

  ipcMain.handle('get-downloaded-tracks-info', async () => {
    try {
      const downloadDir = getDownloadDir();
      if (!fs.existsSync(downloadDir)) return [];
      const files = fs.readdirSync(downloadDir);
      const result = [];
      for (const file of files) {
        if (file.toLowerCase().endsWith('.mp3')) {
          const filePath = path.join(downloadDir, file);
          try {
            const stat = fs.statSync(filePath);
            if (stat.isFile() && stat.size >= 10240) {
              const baseName = file.slice(0, -4);
              const baseKey = baseName.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
              result.push({
                fileName: file,
                baseKey,
                baseName,
                filePath,
                size: stat.size
              });
            }
          } catch (e) {}
        }
      }
      return result;
    } catch (e) {
      console.warn('Failed to read downloaded tracks:', e);
      return [];
    }
  });

  ipcMain.handle('is-track-downloaded', async (_, track) => {
    const valid = validateTrack(track);
    if (!valid) return false;
    return Boolean(findDownloadedTrackFile(valid));
  });

  ipcMain.handle('get-lyrics', async (_, track) => {
    const valid = validateTrack(track);
    if (!valid) return { error: 'Invalid track data' };
    return await fetchLyrics(valid);
  });

  ipcMain.handle('search-lyrics-query', async (_, query) => {
    if (typeof query !== 'string') return [];
    return await searchLyricsManual(query);
  });

  ipcMain.handle('open-download-dir', () => {
    const dir = getDownloadDir();
    shell.openPath(dir);
    return dir;
  });

  const artworkCache = new Map();

  async function resolveOnlineArtwork(track) {
    if (!track) return null;
    const cleanArtist = (track.artist || '').replace(/\s*\(.*\)/g, '').trim();
    const cleanTitle = (track.title || '').replace(/\s*\(.*\)/g, '').trim();
    const key = `${cleanArtist.toLowerCase()}:::${cleanTitle.toLowerCase()}`;
    if (artworkCache.has(key)) return artworkCache.get(key);

    const query = `${cleanArtist} ${cleanTitle}`.trim();
    if (!query || query.length < 2) return null;

    try {
      const raw = await fetchUrl(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=1`, {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
      });
      const json = JSON.parse(raw);
      if (json.results && json.results.length > 0) {
        const art = json.results[0].artworkUrl100 ? json.results[0].artworkUrl100.replace('100x100bb', '512x512bb') : null;
        if (art && art.startsWith('http')) {
          artworkCache.set(key, art);
          return art;
        }
      }
    } catch (e) {}

    artworkCache.set(key, null);
    return null;
  }

  ipcMain.handle('update-discord-rpc', async (_, data) => {
    if (!data || typeof data !== 'object') return discordRpc.getStatus();
    if (data.track) {
      const valid = validateTrack(data.track);
      if (!valid) return discordRpc.getStatus();
      data.track = valid;
    }
    if (data.track && (!data.track.artworkUrl || !data.track.artworkUrl.startsWith('http'))) {
      const cleanArtist = (data.track.artist || '').replace(/\s*\(.*\)/g, '').trim();
      const cleanTitle = (data.track.title || '').replace(/\s*\(.*\)/g, '').trim();
      const key = `${cleanArtist.toLowerCase()}:::${cleanTitle.toLowerCase()}`;

      if (artworkCache.has(key)) {
        const cached = artworkCache.get(key);
        if (cached) data.track.remoteArtworkUrl = cached;
      } else {
        resolveOnlineArtwork(data.track).then(art => {
          if (art && discordRpc.lastState?.track && discordRpc.lastState.track.id === data.track.id) {
            discordRpc.lastState.track.remoteArtworkUrl = art;
            discordRpc.updateActivity(discordRpc.lastState).catch(() => {});
          }
        }).catch(() => {});
      }
    }

    await discordRpc.updateActivity(data);
    return discordRpc.getStatus();
  });

  ipcMain.handle('clear-discord-rpc', async () => {
    await discordRpc.clearActivity();
    return discordRpc.getStatus();
  });

  ipcMain.handle('toggle-discord-rpc', async (_, enable) => {
    discordRpc.setEnabled(enable);
    return discordRpc.getStatus();
  });

  ipcMain.handle('get-discord-status', () => discordRpc.getStatus());

  ipcMain.handle('is-ytdlp-available', () => getIsYtDlpAvailable());

  ipcMain.handle('lastfm-get-status', () => {
    const lfm = getLastFm();
    return lfm ? lfm.getStatus() : { connected: false, enabled: false, username: null };
  });

  ipcMain.handle('lastfm-start-auth', async () => {
    const lfm = getLastFm();
    if (!lfm) return { success: false, error: 'LastFm not initialized' };
    return await lfm.startAuth();
  });

  ipcMain.handle('lastfm-complete-auth', async (_, token) => {
    const lfm = getLastFm();
    if (!lfm) return { success: false, error: 'LastFm not initialized' };
    return await lfm.completeAuth(token);
  });

  ipcMain.handle('lastfm-toggle', async (_, enable) => {
    const lfm = getLastFm();
    if (!lfm) return { connected: false, enabled: false, username: null };
    return lfm.toggle(enable);
  });

  ipcMain.handle('lastfm-disconnect', async () => {
    const lfm = getLastFm();
    if (!lfm) return { connected: false, enabled: false, username: null };
    return lfm.disconnect();
  });

  ipcMain.handle('lastfm-now-playing', async (_, track) => {
    const lfm = getLastFm();
    if (!lfm) return false;
    const valid = validateTrack(track);
    if (!valid) return false;
    await lfm.updateNowPlaying(valid);
    return true;
  });

  ipcMain.handle('lastfm-scrobble', async (_, { track, timestamp } = {}) => {
    const lfm = getLastFm();
    if (!lfm) return { success: false };
    const valid = validateTrack(track);
    if (!valid) return { success: false, error: 'Invalid track data' };
    const ts = (typeof timestamp === 'number' && timestamp > 0) ? timestamp : Math.floor(Date.now() / 1000);
    return await lfm.scrobble(valid, ts);
  });

  ipcMain.handle('get-favorites-backup', () => readJsonBackup('favorites_autobackup.json', []));

  ipcMain.handle('save-favorites-backup', async (_, favs) => {
    if (!Array.isArray(favs)) return false;
    try {
      writeJsonBackupAtomic('favorites_autobackup.json', favs);
      return true;
    } catch (err) {
      console.warn('[BACKUP] Failed to save favorites:', err.message);
      return false;
    }
  });

  ipcMain.handle('get-favorite-artists-backup', () => readJsonBackup('favorite_artists_autobackup.json', []));

  ipcMain.handle('save-favorite-artists-backup', async (_, artists) => {
    if (!Array.isArray(artists)) return false;
    try {
      writeJsonBackupAtomic('favorite_artists_autobackup.json', artists);
      return true;
    } catch (e) {
      console.warn('Failed to save favorite artists backup:', e.message);
      return false;
    }
  });

  ipcMain.handle('get-playlists-backup', () => readJsonBackup('playlists_autobackup.json', []));

  ipcMain.handle('save-playlists-backup', async (_, playlists) => {
    if (!Array.isArray(playlists)) return false;
    try {
      writeJsonBackupAtomic('playlists_autobackup.json', playlists);
      return true;
    } catch (err) {
      console.warn('[BACKUP] Failed to save playlists:', err.message);
      return false;
    }
  });

  ipcMain.on('window-minimize', () => {
    const win = getMainWindow();
    if (win) win.minimize();
  });

  ipcMain.on('window-maximize', () => {
    const win = getMainWindow();
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  ipcMain.on('window-close', () => {
    const win = getMainWindow();
    if (win) win.close();
  });
}

module.exports = {
  registerIpcHandlers
};
