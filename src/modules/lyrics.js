// Pulse Player - Lyrics, Synced Karaoke & Custom Lyrics Modal
(() => {
  function createLyricsController({ audio, getCurrentTrack, switchView, navigateBack, getCurrentNavView, showToast, safeCssUrl }) {
    const { safeParseLS } = window.PulseHelpers;

    const btnLyrics = document.getElementById('btnLyrics');
    const btnToggleLyricsFormat = document.getElementById('btnToggleLyricsFormat');
    const lyricsFormatLabel = document.getElementById('lyricsFormatLabel');
    const lyricsBackdrop = document.getElementById('lyricsBackdrop');
    const lyricsTrackTitle = document.getElementById('lyricsTrackTitle') || document.getElementById('focusTrackTitle');
    const lyricsTrackArtist = document.getElementById('lyricsTrackArtist') || document.getElementById('focusTrackArtist');
    const focusTrackTitle = document.getElementById('focusTrackTitle');
    const focusTrackArtist = document.getElementById('focusTrackArtist');
    const lyricsSourceBadge = document.getElementById('lyricsSourceBadge');
    const btnCloseLyrics = document.getElementById('btnCloseLyrics');
    const lyricsManualInput = document.getElementById('lyricsManualInput');
    const btnSearchLyricsManual = document.getElementById('btnSearchLyricsManual');
    const btnSaveLyricsQuery = document.getElementById('btnSaveLyricsQuery');
    const btnSaveLyricsQueryText = document.getElementById('btnSaveLyricsQueryText');
    const lyricsScrollContainer = document.getElementById('lyricsScrollContainer');
    const lyricsLoader = document.getElementById('lyricsLoader');
    const lyricsEmpty = document.getElementById('lyricsEmpty');
    const lyricsContent = document.getElementById('lyricsContent');
    const manualLyricsModal = document.getElementById('manualLyricsModal');
    const manualLyricsTextarea = document.getElementById('manualLyricsTextarea');
    const btnCloseManualLyrics = document.getElementById('btnCloseManualLyrics');
    const btnCancelManualLyrics = document.getElementById('btnCancelManualLyrics');
    const btnSaveManualLyrics = document.getElementById('btnSaveManualLyrics');

    let isLyricsOpen = false;
    let isLyricsNotFound = false;
    let parsedLyrics = [];
    let isSyncedLyrics = false;
    let currentLyricsTrackId = null;
    let currentActiveLyricIndex = -1;
    let currentTrackRawLrc = null;
    let currentLyricsFormat = 'lrc';
    let lyricsScrollAnimId = null;

    const savedLyricsQueries = safeParseLS('pulse_lyrics_queries', {});
    const customLyricsStore = safeParseLS('pulse_custom_lyrics', {});

    function smoothScrollLyricsTo(container, targetY, duration = 380) {
      if (lyricsScrollAnimId) {
        cancelAnimationFrame(lyricsScrollAnimId);
        lyricsScrollAnimId = null;
      }
      const startY = container.scrollTop;
      const diff = targetY - startY;
      if (Math.abs(diff) < 1) return;

      const startTime = performance.now();
      function easeOutCubic(t) {
        return 1 - Math.pow(1 - t, 3);
      }

      function step(now) {
        const elapsed = now - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const eased = easeOutCubic(progress);
        container.scrollTop = startY + diff * eased;
        if (progress < 1) {
          lyricsScrollAnimId = requestAnimationFrame(step);
        } else {
          lyricsScrollAnimId = null;
        }
      }
      lyricsScrollAnimId = requestAnimationFrame(step);
    }

    function getSavedLyricsQuery(track) {
      if (!track) return null;
      const idKey = String(track.id);
      const normKey = `${(track.artist || '').toLowerCase().trim()}:::${(track.title || '').toLowerCase().trim()}`;
      return savedLyricsQueries[idKey] || savedLyricsQueries[normKey] || null;
    }

    function setSavedLyricsQuery(track, query) {
      if (!track) return;
      const idKey = String(track.id);
      const normKey = `${(track.artist || '').toLowerCase().trim()}:::${(track.title || '').toLowerCase().trim()}`;
      if (query) {
        savedLyricsQueries[idKey] = query;
        savedLyricsQueries[normKey] = query;
      } else {
        delete savedLyricsQueries[idKey];
        delete savedLyricsQueries[normKey];
      }
      localStorage.setItem('pulse_lyrics_queries', JSON.stringify(savedLyricsQueries));
    }

    function getCustomLyrics(track) {
      if (!track) return null;
      const idKey = String(track.id);
      const normKey = `${(track.artist || '').toLowerCase().trim()}:::${(track.title || '').toLowerCase().trim()}`;
      return customLyricsStore[idKey] || customLyricsStore[normKey] || null;
    }

    function setCustomLyrics(track, text) {
      if (!track) return;
      const idKey = String(track.id);
      const normKey = `${(track.artist || '').toLowerCase().trim()}:::${(track.title || '').toLowerCase().trim()}`;
      if (text && text.trim()) {
        customLyricsStore[idKey] = text.trim();
        customLyricsStore[normKey] = text.trim();
      } else {
        delete customLyricsStore[idKey];
        delete customLyricsStore[normKey];
      }
      localStorage.setItem('pulse_custom_lyrics', JSON.stringify(customLyricsStore));
    }

    function openManualLyricsModal() {
      const currentTrack = getCurrentTrack();
      if (!manualLyricsModal || !currentTrack) return;
      const existing = getCustomLyrics(currentTrack);
      if (manualLyricsTextarea) {
        manualLyricsTextarea.value = existing || '';
      }
      manualLyricsModal.style.display = 'flex';
      setTimeout(() => {
        if (manualLyricsTextarea) manualLyricsTextarea.focus();
      }, 50);
    }

    function closeManualLyricsModal() {
      if (manualLyricsModal) {
        manualLyricsModal.style.display = 'none';
      }
    }

    function saveManualLyricsFromModal() {
      const currentTrack = getCurrentTrack();
      if (!currentTrack || !manualLyricsTextarea) return;
      const text = manualLyricsTextarea.value.trim();
      if (!text) {
        showToast('Введи текст песни');
        return;
      }
      setCustomLyrics(currentTrack, text);
      closeManualLyricsModal();
      showToast('Текст сохранён за треком');
      loadLyrics();
    }

    if (btnCloseManualLyrics) btnCloseManualLyrics.addEventListener('click', closeManualLyricsModal);
    if (btnCancelManualLyrics) btnCancelManualLyrics.addEventListener('click', closeManualLyricsModal);
    if (btnSaveManualLyrics) btnSaveManualLyrics.addEventListener('click', saveManualLyricsFromModal);
    if (manualLyricsTextarea) {
      manualLyricsTextarea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          saveManualLyricsFromModal();
        }
      });
    }

    function stripLrcBrackets(text) {
      if (!text) return '';
      const rawLines = text
        .split(/\r?\n/)
        .filter(line => !/^\s*\[[a-z]{1,10}:.*?\]\s*$/i.test(line))
        .map(line => line
          .replace(/\[\d{1,2}:\d{2}(?:\.\d+)?\]/g, '')
          .replace(/\[[a-z]{1,10}:.*?\]/gi, '')
          .trim()
        );

      const result = [];
      let prevEmpty = true;
      for (const line of rawLines) {
        if (!line) {
          if (!prevEmpty) {
            result.push('');
            prevEmpty = true;
          }
        } else {
          result.push(line);
          prevEmpty = false;
        }
      }
      return result.join('\n');
    }

    function parseLRC(text) {
      if (!text) return [];
      const lines = text.split(/\r?\n/);
      const result = [];
      const timeRegex = /\[(\d{1,2}):(\d{2}(?:\.\d+)?)\](.*)/;

      for (const line of lines) {
        const match = line.match(timeRegex);
        if (match) {
          const min = parseFloat(match[1]);
          const sec = parseFloat(match[2]);
          const time = min * 60 + sec;
          const lineText = match[3].trim();
          if (lineText) {
            result.push({ time, text: lineText });
          }
        }
      }
      return result.sort((a, b) => a.time - b.time);
    }

    function renderSyncedLyrics(lyricsList) {
      isSyncedLyrics = true;
      lyricsContent.innerHTML = '';
      lyricsList.forEach((item, idx) => {
        const lineEl = document.createElement('div');
        lineEl.className = 'lyric-line';
        lineEl.dataset.idx = idx;
        lineEl.textContent = item.text;

        lineEl.addEventListener('click', () => {
          audio.currentTime = item.time;
          if (audio.paused) audio.play();
        });

        lyricsContent.appendChild(lineEl);
      });
    }

    function renderPlainLyrics(text) {
      isSyncedLyrics = false;
      lyricsContent.innerHTML = '';
      const cleanText = stripLrcBrackets(text);
      const plainBox = document.createElement('div');
      plainBox.className = 'plain-lyrics-container';

      const lines = cleanText.split(/\r?\n/);
      lines.forEach(l => {
        const p = document.createElement('div');
        p.className = l.trim() ? 'plain-lyric-row' : 'plain-lyric-gap';
        p.textContent = l.trim() || '';
        plainBox.appendChild(p);
      });
      lyricsContent.appendChild(plainBox);
    }

    async function loadLyrics(forceQuery = null) {
      const currentTrack = getCurrentTrack();
      if (!currentTrack) {
        currentTrackRawLrc = null;
        if (btnToggleLyricsFormat) btnToggleLyricsFormat.style.display = 'none';
        if (lyricsTrackTitle) lyricsTrackTitle.textContent = 'Нет воспроизведения';
        if (lyricsTrackArtist) lyricsTrackArtist.textContent = '—';
        if (focusTrackTitle) focusTrackTitle.textContent = 'Нет воспроизведения';
        if (focusTrackArtist) focusTrackArtist.textContent = '—';
        if (lyricsManualInput) lyricsManualInput.value = '';
        lyricsContent.innerHTML = '';
        lyricsLoader.style.display = 'none';
        lyricsEmpty.style.display = 'flex';
        return;
      }

      if (lyricsTrackTitle) lyricsTrackTitle.textContent = currentTrack.title;
      if (lyricsTrackArtist) lyricsTrackArtist.textContent = currentTrack.artist;
      if (focusTrackTitle) focusTrackTitle.textContent = currentTrack.title;
      if (focusTrackArtist) focusTrackArtist.textContent = currentTrack.artist;

      if (lyricsBackdrop) {
        const cssArt = currentTrack.artworkUrl ? safeCssUrl(currentTrack.artworkUrl) : '';
        lyricsBackdrop.style.backgroundImage = cssArt ? `url("${cssArt}")` : 'none';
      }

      const savedQuery = getSavedLyricsQuery(currentTrack);
      const effectiveQuery = forceQuery !== null ? forceQuery : (savedQuery || null);

      if (lyricsManualInput) {
        if (savedQuery) {
          lyricsManualInput.value = savedQuery;
        } else if (forceQuery !== null) {
          lyricsManualInput.value = forceQuery;
        } else {
          const art = (currentTrack.artist || '').trim();
          const tit = (currentTrack.title || '').trim();
          lyricsManualInput.value = (art && !tit.toLowerCase().includes(art.toLowerCase())) ? `${art} ${tit}` : tit;
        }
      }

      if (btnSaveLyricsQuery) {
        if (savedQuery) {
          btnSaveLyricsQuery.classList.add('active');
          if (btnSaveLyricsQueryText) btnSaveLyricsQueryText.textContent = 'Запомнено';
          btnSaveLyricsQuery.title = `Название сохранено за треком (${savedQuery}). Клик — сбросить`;
        } else {
          btnSaveLyricsQuery.classList.remove('active');
          if (btnSaveLyricsQueryText) btnSaveLyricsQueryText.textContent = 'Запомнить';
          btnSaveLyricsQuery.title = 'Запомнить это название для текущей песни';
        }
      }

      if (!forceQuery && currentLyricsTrackId === currentTrack.id && parsedLyrics.length > 0) {
        return;
      }

      currentLyricsTrackId = currentTrack.id;
      lyricsContent.innerHTML = '';
      lyricsEmpty.style.display = 'none';
      lyricsLoader.style.display = 'flex';
      parsedLyrics = [];
      isSyncedLyrics = false;
      currentActiveLyricIndex = -1;
      if (lyricsScrollAnimId) {
        cancelAnimationFrame(lyricsScrollAnimId);
        lyricsScrollAnimId = null;
      }

      const customText = getCustomLyrics(currentTrack);
      if (!forceQuery && customText) {
        lyricsLoader.style.display = 'none';
        isLyricsNotFound = false;
        const isLrc = /\[\d{1,2}:\d{2}/.test(customText);
        if (isLrc) {
          currentTrackRawLrc = customText;
          currentLyricsFormat = 'lrc';
          if (btnToggleLyricsFormat) {
            btnToggleLyricsFormat.style.display = 'inline-flex';
            btnToggleLyricsFormat.classList.remove('plain-mode');
            if (lyricsFormatLabel) lyricsFormatLabel.textContent = 'Караоке (LRC)';
          }
          parsedLyrics = parseLRC(customText);
          renderSyncedLyrics(parsedLyrics);
        } else {
          currentTrackRawLrc = null;
          if (btnToggleLyricsFormat) btnToggleLyricsFormat.style.display = 'none';
          parsedLyrics = [];
          renderPlainLyrics(customText);
        }
        if (lyricsSourceBadge) {
          lyricsSourceBadge.textContent = isLrc ? 'ПОЛЬЗОВАТЕЛЬСКИЙ (LRC)' : 'ПОЛЬЗОВАТЕЛЬСКИЙ (ТЕКСТ)';
          lyricsSourceBadge.style.display = 'inline-block';
        }
        return;
      }

      try {
        const data = effectiveQuery
          ? await window.api.searchLyricsQuery(effectiveQuery)
          : await window.api.getLyrics(currentTrack);

        lyricsLoader.style.display = 'none';

        if (!data || (!data.syncedLyrics && !data.plainLyrics && !data.instrumental)) {
          currentTrackRawLrc = null;
          if (btnToggleLyricsFormat) btnToggleLyricsFormat.style.display = 'none';
          isLyricsNotFound = true;
          lyricsEmpty.style.display = 'flex';
          lyricsEmpty.innerHTML = `
            <div class="empty-icon">📝</div>
            <h3>Текст не найден</h3>
            <p>Для этого трека пока нет текста в базе. Попробуй уточнить название в поиске выше или добавь текст вручную.</p>
            <button class="btn-manual-lyrics-add" id="btnOpenManualLyrics">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
              <span>Добавить текст вручную (Ctrl+Shift+L)</span>
            </button>
          `;
          const btnOpen = document.getElementById('btnOpenManualLyrics');
          if (btnOpen) btnOpen.addEventListener('click', openManualLyricsModal);
          if (lyricsSourceBadge) lyricsSourceBadge.style.display = 'none';
          return;
        }

        isLyricsNotFound = false;

        if (data.instrumental) {
          currentTrackRawLrc = null;
          if (btnToggleLyricsFormat) btnToggleLyricsFormat.style.display = 'none';
          lyricsEmpty.style.display = 'flex';
          lyricsEmpty.innerHTML = `
            <div class="empty-icon">🎹</div>
            <h3>Инструментальный трек</h3>
            <p>В этом треке нет вокала / текста (Instrumental).</p>
          `;
          if (lyricsSourceBadge) {
            lyricsSourceBadge.textContent = 'INSTRUMENTAL';
            lyricsSourceBadge.style.display = 'inline-block';
          }
          return;
        }

        if (data.source && lyricsSourceBadge) {
          lyricsSourceBadge.textContent = data.source;
          lyricsSourceBadge.style.display = 'inline-block';
        } else if (lyricsSourceBadge) {
          lyricsSourceBadge.style.display = 'none';
        }

        if (data.syncedLyrics) {
          currentTrackRawLrc = data.syncedLyrics;
          currentLyricsFormat = 'lrc';
          if (btnToggleLyricsFormat) {
            btnToggleLyricsFormat.style.display = 'inline-flex';
            btnToggleLyricsFormat.classList.remove('plain-mode');
            if (lyricsFormatLabel) lyricsFormatLabel.textContent = 'Караоке (LRC)';
          }
          parsedLyrics = parseLRC(data.syncedLyrics);
          if (!parsedLyrics.length) {
            currentTrackRawLrc = null;
            if (btnToggleLyricsFormat) btnToggleLyricsFormat.style.display = 'none';
            if (data.plainLyrics) {
              renderPlainLyrics(data.plainLyrics);
            } else {
              isLyricsNotFound = true;
              lyricsEmpty.style.display = 'flex';
            }
            return;
          }
          renderSyncedLyrics(parsedLyrics);
        } else if (data.plainLyrics) {
          currentTrackRawLrc = null;
          if (btnToggleLyricsFormat) btnToggleLyricsFormat.style.display = 'none';
          renderPlainLyrics(data.plainLyrics);
        } else {
          currentTrackRawLrc = null;
          if (btnToggleLyricsFormat) btnToggleLyricsFormat.style.display = 'none';
          isLyricsNotFound = true;
          lyricsEmpty.style.display = 'flex';
        }
      } catch (err) {
        currentTrackRawLrc = null;
        if (btnToggleLyricsFormat) btnToggleLyricsFormat.style.display = 'none';
        lyricsLoader.style.display = 'none';
        isLyricsNotFound = true;
        lyricsEmpty.style.display = 'flex';
        console.error('Failed to load lyrics:', err);
      }
    }

    if (btnToggleLyricsFormat) {
      btnToggleLyricsFormat.addEventListener('click', () => {
        if (!currentTrackRawLrc) return;
        if (currentLyricsFormat === 'lrc') {
          currentLyricsFormat = 'plain';
          btnToggleLyricsFormat.classList.add('plain-mode');
          if (lyricsFormatLabel) lyricsFormatLabel.textContent = 'Обычный текст';
          renderPlainLyrics(currentTrackRawLrc);
        } else {
          currentLyricsFormat = 'lrc';
          btnToggleLyricsFormat.classList.remove('plain-mode');
          if (lyricsFormatLabel) lyricsFormatLabel.textContent = 'Караоке (LRC)';
          parsedLyrics = parseLRC(currentTrackRawLrc);
          renderSyncedLyrics(parsedLyrics);
          currentActiveLyricIndex = -1;
        }
      });
    }

    if (btnSaveLyricsQuery) {
      btnSaveLyricsQuery.addEventListener('click', () => {
        const currentTrack = getCurrentTrack();
        if (!currentTrack) return;
        const currentSaved = getSavedLyricsQuery(currentTrack);
        const inputVal = lyricsManualInput.value.trim();

        if (currentSaved) {
          setSavedLyricsQuery(currentTrack, null);
          btnSaveLyricsQuery.classList.remove('active');
          if (btnSaveLyricsQueryText) btnSaveLyricsQueryText.textContent = 'Запомнить';
          btnSaveLyricsQuery.title = 'Запомнить это название для текущей песни';
          lyricsManualInput.value = `${currentTrack.artist || ''} ${currentTrack.title || ''}`.trim();
          showToast('Поисковое название сброшено к оригинальному');
          loadLyrics();
        } else {
          if (!inputVal) {
            showToast('Введи название трека');
            return;
          }
          setSavedLyricsQuery(currentTrack, inputVal);
          btnSaveLyricsQuery.classList.add('active');
          if (btnSaveLyricsQueryText) btnSaveLyricsQueryText.textContent = 'Запомнено';
          btnSaveLyricsQuery.title = `Название сохранено за треком (${inputVal}). Клик — сбросить`;
          showToast(`Название "${inputVal}" закреплено за треком`);
          loadLyrics(inputVal);
        }
      });
    }

    const triggerManualSearch = () => {
      const currentTrack = getCurrentTrack();
      const q = lyricsManualInput.value.trim() || `${currentTrack?.artist || ''} ${currentTrack?.title || ''}`.trim();
      if (q && currentTrack) {
        setSavedLyricsQuery(currentTrack, q);
        if (btnSaveLyricsQuery) {
          btnSaveLyricsQuery.classList.add('active');
          if (btnSaveLyricsQueryText) btnSaveLyricsQueryText.textContent = 'Запомнено';
          btnSaveLyricsQuery.title = `Название сохранено за треком (${q}). Клик — сбросить`;
        }
        showToast(`Ищем и запоминаем: "${q}"`);
        loadLyrics(q);
      }
    };

    if (lyricsManualInput) {
      lyricsManualInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') triggerManualSearch();
      });
    }

    if (btnSearchLyricsManual) {
      btnSearchLyricsManual.addEventListener('click', triggerManualSearch);
    }

    if (lyricsScrollContainer) {
      lyricsScrollContainer.addEventListener('wheel', () => {
        if (lyricsScrollAnimId) {
          cancelAnimationFrame(lyricsScrollAnimId);
          lyricsScrollAnimId = null;
        }
      }, { passive: true });
    }

    function toggleLyrics() {
      if (getCurrentNavView() === 'lyrics') {
        navigateBack();
      } else {
        switchView('lyrics');
      }
    }

    if (btnLyrics) btnLyrics.addEventListener('click', toggleLyrics);
    if (btnCloseLyrics) btnCloseLyrics.addEventListener('click', navigateBack);

    function syncTime(cur) {
      if (!isLyricsOpen || !isSyncedLyrics || parsedLyrics.length === 0) return;
      let targetIdx = -1;
      for (let i = 0; i < parsedLyrics.length; i++) {
        if (cur >= parsedLyrics[i].time) {
          targetIdx = i;
        } else {
          break;
        }
      }

      if (targetIdx !== currentActiveLyricIndex && targetIdx >= 0) {
        const prevEl = lyricsContent.querySelector('.lyric-line.active');
        if (prevEl) prevEl.classList.remove('active');

        const curEl = lyricsContent.children[targetIdx];
        if (curEl) {
          curEl.classList.add('active');
          if (lyricsScrollContainer) {
            const container = lyricsScrollContainer;
            let elTop = curEl.offsetTop;
            let p = curEl.offsetParent;
            while (p && p !== container) {
              elTop += p.offsetTop;
              p = p.offsetParent;
            }
            const targetOffset = (elTop + curEl.offsetHeight / 2) - (container.clientHeight / 2);
            smoothScrollLyricsTo(container, Math.max(0, targetOffset), 380);
          }
        }
        currentActiveLyricIndex = targetIdx;
      }
    }

    return {
      loadLyrics,
      toggleLyrics,
      openManualLyricsModal,
      closeManualLyricsModal,
      syncTime,
      setIsOpen: (val) => { isLyricsOpen = Boolean(val); },
      getIsOpen: () => isLyricsOpen,
      getIsNotFound: () => isLyricsNotFound,
      isModalOpen: () => Boolean(manualLyricsModal && manualLyricsModal.style.display !== 'none'),
      isManualInputFocused: () => Boolean(lyricsManualInput && document.activeElement === lyricsManualInput)
    };
  }

  window.PulseLyrics = { createLyricsController };
})();
