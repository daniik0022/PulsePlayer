// Pulse Player - Web Audio DSP Engine (Audio Lab) & Visualizer
(() => {
  const REMIX_PRESETS = {
    normal: {
      speed: 1.0,
      vinylPitch: true,
      reverbWet: 0.0,
      reverbDecay: 2.6,
      bassBoost: 0.0,
      treble: 0.0,
      preset: 'normal'
    },
    slowed: {
      speed: 0.88,
      vinylPitch: true,
      reverbWet: 0.0,
      reverbDecay: 3.2,
      bassBoost: 4.5,
      treble: -1.0,
      preset: 'slowed'
    },
    nightcore: {
      speed: 1.25,
      vinylPitch: true,
      reverbWet: 0.0,
      reverbDecay: 2.0,
      bassBoost: 2.0,
      treble: 2.5,
      preset: 'nightcore'
    },
    chopped: {
      speed: 0.76,
      vinylPitch: true,
      reverbWet: 0.22,
      reverbDecay: 2.2,
      bassBoost: 6.5,
      treble: -2.0,
      preset: 'chopped'
    },
    space: {
      speed: 0.88,
      vinylPitch: true,
      reverbWet: 0.60,
      reverbDecay: 4.5,
      bassBoost: 3.0,
      treble: 1.0,
      preset: 'space'
    },
    clean: {
      speed: 1.15,
      vinylPitch: false,
      reverbWet: 0.0,
      reverbDecay: 2.0,
      bassBoost: 0.0,
      treble: 0.0,
      preset: 'clean'
    }
  };

  function createDspController({ audio, canvas, getIsPlaying, getIsVisualizerActive, showToast }) {
    const canvasCtx = canvas.getContext('2d');

    const btnRemixLab = document.getElementById('btnRemixLab');
    const remixActiveBadge = document.getElementById('remixActiveBadge');
    const remixLabModal = document.getElementById('remixLabModal');
    const btnCloseRemixLab = document.getElementById('btnCloseRemixLab');
    const sliderRemixSpeed = document.getElementById('sliderRemixSpeed');
    const valRemixSpeed = document.getElementById('valRemixSpeed');
    const fillRemixSpeed = document.getElementById('fillRemixSpeed');
    const btnPitchVinyl = document.getElementById('btnPitchVinyl');
    const btnPitchLock = document.getElementById('btnPitchLock');
    const sliderRemixReverb = document.getElementById('sliderRemixReverb');
    const valRemixReverb = document.getElementById('valRemixReverb');
    const fillRemixReverb = document.getElementById('fillRemixReverb');
    const sliderRemixDecay = document.getElementById('sliderRemixDecay');
    const valRemixDecay = document.getElementById('valRemixDecay');
    const fillRemixDecay = document.getElementById('fillRemixDecay');
    const sliderRemixBass = document.getElementById('sliderRemixBass');
    const valRemixBass = document.getElementById('valRemixBass');
    const fillRemixBass = document.getElementById('fillRemixBass');
    const sliderRemixTreble = document.getElementById('sliderRemixTreble');
    const valRemixTreble = document.getElementById('valRemixTreble');
    const fillRemixTreble = document.getElementById('fillRemixTreble');
    const btnResetRemixLab = document.getElementById('btnResetRemixLab');

    let audioCtx = null;
    let analyser = null;
    let dataArray = null;
    let sourceNode = null;
    let bassFilterNode = null;
    let trebleFilterNode = null;
    let dryGainNode = null;
    let wetGainNode = null;
    let convolverNode = null;
    let reverbDampFilter = null;
    let compressorNode = null;
    let mixBusNode = null;

    const dspConfig = { ...REMIX_PRESETS.normal };

    try {
      const savedDsp = localStorage.getItem('pulse_dsp_config');
      if (savedDsp) {
        const parsed = JSON.parse(savedDsp);
        if (parsed && typeof parsed === 'object') {
          Object.assign(dspConfig, parsed);
        }
      }
    } catch (e) {}

    function saveDspConfig() {
      try {
        localStorage.setItem('pulse_dsp_config', JSON.stringify(dspConfig));
      } catch (e) {}
    }

    function buildImpulseResponse(durationSec, decayFactor, sampleRate) {
      const length = Math.max(1024, Math.floor(sampleRate * durationSec));
      const impulse = audioCtx.createBuffer(2, length, sampleRate);
      const left = impulse.getChannelData(0);
      const right = impulse.getChannelData(1);

      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decayFactor);
        const earlyBoost = (i < sampleRate * 0.03) ? 1.5 : 1.0;
        left[i] = (Math.random() * 2 - 1) * env * earlyBoost;
        right[i] = (Math.random() * 2 - 1) * env * earlyBoost;
      }
      return impulse;
    }

    function updateReverbImpulse(decaySec = 2.6) {
      if (!audioCtx || !convolverNode) return;
      try {
        convolverNode.buffer = buildImpulseResponse(decaySec, 2.6, audioCtx.sampleRate);
      } catch (e) {
        console.warn('[AUDIO LAB] Reverb impulse generation error:', e);
      }
    }

    function renderVisualizer() {
      requestAnimationFrame(renderVisualizer);
      if (!getIsVisualizerActive() || !analyser || !getIsPlaying()) {
        canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }

      analyser.getByteFrequencyData(dataArray);
      canvasCtx.clearRect(0, 0, canvas.width, canvas.height);

      const playerRight = document.querySelector('.player-right');
      const targetWidth = playerRight ? Math.max(200, playerRight.offsetLeft - 8) : canvas.width;

      const slotWidth = 18;
      const count = Math.max(12, Math.floor(targetWidth / slotWidth));
      const barWidth = targetWidth / count;
      let x = 0;

      const minBin = 1;
      const maxBin = Math.min(analyser.frequencyBinCount - 1, 56);

      for (let i = 0; i < count; i++) {
        const norm = i / Math.max(1, count - 1);
        const binIdx = Math.min(maxBin, Math.floor(Math.pow(norm, 1.45) * (maxBin - minBin)) + minBin);

        const tilt = 1.0 + (norm * 1.35);
        const rawVal = ((dataArray[binIdx] || 0) / 255) * tilt;
        const compressed = Math.pow(Math.min(1.0, rawVal * 0.88), 1.28);
        const val = Math.max(0.02, Math.min(0.78, compressed));

        const barHeight = val * canvas.height;
        const by = canvas.height - barHeight;
        const bw = Math.max(5, barWidth - 3);

        const grad = canvasCtx.createLinearGradient(0, canvas.height, 0, by);
        grad.addColorStop(0, 'rgba(0, 240, 255, 0.04)');
        grad.addColorStop(0.35, 'rgba(0, 240, 255, 0.45)');
        grad.addColorStop(0.8, 'rgba(255, 0, 85, 0.75)');
        grad.addColorStop(1, 'rgba(255, 0, 128, 0.98)');

        canvasCtx.fillStyle = grad;
        canvasCtx.beginPath();
        if (canvasCtx.roundRect) {
          canvasCtx.roundRect(x, by, bw, barHeight, [3, 3, 0, 0]);
        } else {
          canvasCtx.rect(x, by, bw, barHeight);
        }
        canvasCtx.fill();

        if (val > 0.32) {
          canvasCtx.fillStyle = val > 0.65 ? '#00f0ff' : 'rgba(255, 255, 255, 0.9)';
          canvasCtx.shadowColor = '#00f0ff';
          canvasCtx.shadowBlur = val > 0.65 ? 8 : 3;
          canvasCtx.fillRect(x, by - 2, bw, 2);
          canvasCtx.shadowBlur = 0;
        }

        x += barWidth;
      }
    }

    function resizeCanvas() {
      if (canvas && canvas.parentElement) {
        canvas.width = canvas.parentElement.clientWidth;
        canvas.height = canvas.parentElement.clientHeight;
      }
    }

    function updateRemixLabUI() {
      if (sliderRemixSpeed) {
        sliderRemixSpeed.value = dspConfig.speed;
        valRemixSpeed.textContent = Number(dspConfig.speed).toFixed(2) + 'x';
        const minSpd = parseFloat(sliderRemixSpeed.min) || 0.5;
        const maxSpd = parseFloat(sliderRemixSpeed.max) || 1.75;
        const pct = Math.max(0, Math.min(100, ((dspConfig.speed - minSpd) / (maxSpd - minSpd)) * 100));
        if (fillRemixSpeed) fillRemixSpeed.style.width = pct + '%';
      }

      if (btnPitchVinyl && btnPitchLock) {
        btnPitchVinyl.classList.toggle('active', !!dspConfig.vinylPitch);
        btnPitchLock.classList.toggle('active', !dspConfig.vinylPitch);
      }

      if (sliderRemixReverb) {
        sliderRemixReverb.value = dspConfig.reverbWet;
        valRemixReverb.textContent = Math.round(dspConfig.reverbWet * 100) + '%';
        const minRev = parseFloat(sliderRemixReverb.min) || 0;
        const maxRev = parseFloat(sliderRemixReverb.max) || 1;
        const pct = Math.max(0, Math.min(100, ((dspConfig.reverbWet - minRev) / (maxRev - minRev)) * 100));
        if (fillRemixReverb) fillRemixReverb.style.width = pct + '%';
      }

      if (sliderRemixDecay) {
        sliderRemixDecay.value = dspConfig.reverbDecay;
        valRemixDecay.textContent = Number(dspConfig.reverbDecay).toFixed(1) + 's';
        const minDec = parseFloat(sliderRemixDecay.min) || 1.0;
        const maxDec = parseFloat(sliderRemixDecay.max) || 5.0;
        const pct = Math.max(0, Math.min(100, ((dspConfig.reverbDecay - minDec) / (maxDec - minDec)) * 100));
        if (fillRemixDecay) fillRemixDecay.style.width = pct + '%';
      }

      if (sliderRemixBass) {
        sliderRemixBass.value = dspConfig.bassBoost;
        valRemixBass.textContent = (dspConfig.bassBoost >= 0 ? '+' : '') + Number(dspConfig.bassBoost).toFixed(1) + ' dB';
        const minBass = parseFloat(sliderRemixBass.min) || -4;
        const maxBass = parseFloat(sliderRemixBass.max) || 10;
        const pct = Math.max(0, Math.min(100, ((dspConfig.bassBoost - minBass) / (maxBass - minBass)) * 100));
        if (fillRemixBass) fillRemixBass.style.width = pct + '%';
      }

      if (sliderRemixTreble) {
        sliderRemixTreble.value = dspConfig.treble;
        valRemixTreble.textContent = (dspConfig.treble >= 0 ? '+' : '') + Number(dspConfig.treble).toFixed(1) + ' dB';
        const minTrb = parseFloat(sliderRemixTreble.min) || -6;
        const maxTrb = parseFloat(sliderRemixTreble.max) || 6;
        const pct = Math.max(0, Math.min(100, ((dspConfig.treble - minTrb) / (maxTrb - minTrb)) * 100));
        if (fillRemixTreble) fillRemixTreble.style.width = pct + '%';
      }

      document.querySelectorAll('.remix-preset-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.preset === dspConfig.preset);
      });

      const isModified = Math.abs(dspConfig.speed - 1.0) > 0.01 || dspConfig.reverbWet > 0.01 || Math.abs(dspConfig.bassBoost) > 0.5 || Math.abs(dspConfig.treble) > 0.5;
      if (btnRemixLab) {
        btnRemixLab.classList.toggle('active', isModified);
      }
      if (remixActiveBadge) {
        remixActiveBadge.style.display = isModified ? 'block' : 'none';
        if (dspConfig.preset === 'slowed') remixActiveBadge.textContent = 'SLOW';
        else if (dspConfig.preset === 'nightcore') remixActiveBadge.textContent = 'SPEED';
        else if (dspConfig.preset === 'chopped') remixActiveBadge.textContent = 'CHOP';
        else remixActiveBadge.textContent = 'FX';
      }
    }

    function applyDspConfig() {
      initWebAudio();

      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const minSpd = parseFloat(sliderRemixSpeed?.min) || 0.5;
      const maxSpd = parseFloat(sliderRemixSpeed?.max) || 1.75;
      const spd = Math.max(minSpd, Math.min(maxSpd, Number(dspConfig.speed) || 1.0));
      if (audio) {
        audio.playbackRate = spd;
        const preserves = !dspConfig.vinylPitch;
        audio.preservesPitch = preserves;
        if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = preserves;
        if ('mozPreservesPitch' in audio) audio.mozPreservesPitch = preserves;
      }

      const cTime = audioCtx ? audioCtx.currentTime : 0;

      if (dryGainNode && wetGainNode) {
        const wet = Math.max(0, Math.min(1, Number(dspConfig.reverbWet) || 0));
        const dry = Math.max(0.65, 1.0 - (wet * 0.45));
        dryGainNode.gain.setTargetAtTime(dry, cTime, 0.03);
        wetGainNode.gain.setTargetAtTime(wet, cTime, 0.03);
      }

      if (bassFilterNode) {
        const bb = Number(dspConfig.bassBoost) || 0;
        bassFilterNode.gain.setTargetAtTime(bb, cTime, 0.03);
      }

      if (trebleFilterNode) {
        const tr = Number(dspConfig.treble) || 0;
        trebleFilterNode.gain.setTargetAtTime(tr, cTime, 0.03);
      }

      updateRemixLabUI();
    }

    function initWebAudio() {
      if (audioCtx) return;
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.82;
        analyser.minDecibels = -85;
        analyser.maxDecibels = -10;
        dataArray = new Uint8Array(analyser.frequencyBinCount);

        sourceNode = audioCtx.createMediaElementSource(audio);

        bassFilterNode = audioCtx.createBiquadFilter();
        bassFilterNode.type = 'lowshelf';
        bassFilterNode.frequency.value = 110;
        bassFilterNode.gain.value = dspConfig.bassBoost;

        trebleFilterNode = audioCtx.createBiquadFilter();
        trebleFilterNode.type = 'highshelf';
        trebleFilterNode.frequency.value = 7500;
        trebleFilterNode.gain.value = dspConfig.treble;

        dryGainNode = audioCtx.createGain();
        dryGainNode.gain.value = 1.0;

        reverbDampFilter = audioCtx.createBiquadFilter();
        reverbDampFilter.type = 'lowpass';
        reverbDampFilter.frequency.value = 4500;

        convolverNode = audioCtx.createConvolver();
        updateReverbImpulse(dspConfig.reverbDecay);

        wetGainNode = audioCtx.createGain();
        wetGainNode.gain.value = 0.0;

        mixBusNode = audioCtx.createGain();

        compressorNode = audioCtx.createDynamicsCompressor();
        compressorNode.threshold.value = -1.5;
        compressorNode.knee.value = 6;
        compressorNode.ratio.value = 12;
        compressorNode.attack.value = 0.003;
        compressorNode.release.value = 0.15;

        sourceNode.connect(bassFilterNode);
        bassFilterNode.connect(trebleFilterNode);

        trebleFilterNode.connect(dryGainNode);
        dryGainNode.connect(mixBusNode);

        trebleFilterNode.connect(reverbDampFilter);
        reverbDampFilter.connect(convolverNode);
        convolverNode.connect(wetGainNode);
        wetGainNode.connect(mixBusNode);

        mixBusNode.connect(compressorNode);
        compressorNode.connect(analyser);
        analyser.connect(audioCtx.destination);

        applyDspConfig();
        renderVisualizer();
      } catch (e) {
        console.warn('Web Audio init skipped:', e);
      }
    }

    function resumeContextIfSuspended() {
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
    }

    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();

    btnRemixLab?.addEventListener('click', () => {
      initWebAudio();
      updateRemixLabUI();
      remixLabModal.style.display = 'flex';
    });

    btnCloseRemixLab?.addEventListener('click', () => {
      remixLabModal.style.display = 'none';
    });

    remixLabModal?.addEventListener('click', (e) => {
      if (e.target === remixLabModal) remixLabModal.style.display = 'none';
    });

    document.querySelectorAll('.remix-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const pKey = btn.dataset.preset;
        const preset = REMIX_PRESETS[pKey];
        if (!preset) return;
        Object.assign(dspConfig, preset);
        updateReverbImpulse(dspConfig.reverbDecay);
        applyDspConfig();
        saveDspConfig();
        showToast(`Audio Lab: пресет ${btn.querySelector('.preset-name')?.textContent || pKey.toUpperCase()}`);
      });
    });

    sliderRemixSpeed?.addEventListener('input', (e) => {
      dspConfig.speed = parseFloat(e.target.value) || 1.0;
      dspConfig.preset = 'custom';
      applyDspConfig();
      saveDspConfig();
    });

    document.querySelectorAll('.remix-quick-markers span').forEach(el => {
      el.addEventListener('click', () => {
        const val = parseFloat(el.dataset.val);
        if (!isNaN(val)) {
          dspConfig.speed = val;
          dspConfig.preset = 'custom';
          applyDspConfig();
          saveDspConfig();
        }
      });
    });

    btnPitchVinyl?.addEventListener('click', () => {
      dspConfig.vinylPitch = true;
      dspConfig.preset = 'custom';
      applyDspConfig();
      saveDspConfig();
    });

    btnPitchLock?.addEventListener('click', () => {
      dspConfig.vinylPitch = false;
      dspConfig.preset = 'custom';
      applyDspConfig();
      saveDspConfig();
    });

    sliderRemixReverb?.addEventListener('input', (e) => {
      dspConfig.reverbWet = parseFloat(e.target.value) || 0;
      dspConfig.preset = 'custom';
      applyDspConfig();
      saveDspConfig();
    });

    sliderRemixDecay?.addEventListener('input', (e) => {
      const decay = parseFloat(e.target.value) || 2.6;
      dspConfig.reverbDecay = decay;
      dspConfig.preset = 'custom';
      valRemixDecay.textContent = decay.toFixed(1) + 's';
      const minDec = parseFloat(sliderRemixDecay.min) || 1.0;
      const maxDec = parseFloat(sliderRemixDecay.max) || 5.0;
      fillRemixDecay.style.width = ((decay - minDec) / (maxDec - minDec) * 100) + '%';
    });

    sliderRemixDecay?.addEventListener('change', () => {
      updateReverbImpulse(dspConfig.reverbDecay);
      applyDspConfig();
      saveDspConfig();
    });

    sliderRemixBass?.addEventListener('input', (e) => {
      dspConfig.bassBoost = parseFloat(e.target.value) || 0;
      dspConfig.preset = 'custom';
      applyDspConfig();
      saveDspConfig();
    });

    sliderRemixTreble?.addEventListener('input', (e) => {
      dspConfig.treble = parseFloat(e.target.value) || 0;
      dspConfig.preset = 'custom';
      applyDspConfig();
      saveDspConfig();
    });

    btnResetRemixLab?.addEventListener('click', () => {
      Object.assign(dspConfig, REMIX_PRESETS.normal);
      updateReverbImpulse(dspConfig.reverbDecay);
      applyDspConfig();
      saveDspConfig();
      showToast('Audio Lab: настройки сброшены в дефолт');
    });

    updateRemixLabUI();

    return {
      initWebAudio,
      applyDspConfig,
      updateRemixLabUI,
      resumeContextIfSuspended,
      getSampleRate: () => audioCtx?.sampleRate || null
    };
  }

  window.PulseDSP = { createDspController };
})();
