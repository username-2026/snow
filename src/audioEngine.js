(function (global) {
  "use strict";

  const SnowGaze = (global.SnowGaze = global.SnowGaze || {});

  const FIRE_AUDIO_SRC = "./u_d3475dm30o-fire-sound-222359.mp3";
  const FIRE_CROSSFADE_SEC = 5.0;
  const FIRE_LOOP_START_OFFSET = 0.5;
  const FIRE_TICK_MS = 50;

  /**
   * 겨울 밤바람(Web Audio API 다층 합성) & 모닥불(실제 MP3 듀얼 덱 Equal-Power 심리스 루프) 엔진
   */
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.initialized = false;
      this.muted = true;

      // 사용자 설정 상태
      this.windVolume = 0.55;
      this.fireVolume = 0.25;
      this.fadeMultiplier = 1.0; // 수면 타이머 페이드아웃 승수
      this.windIntensity = 0.3; // 눈 물리 엔진에서 전달되는 실시간 풍속
      this.theme = "streetlight";
      this.windToneScale = 1.0;

      // 마스터 및 잔향 버스 (겨울 밤바람용)
      this.preMaster = null;
      this.reverbSend = null;
      this.masterGain = null;

      // 겨울 바람 3중 레이어 노드
      this.windBus = null;
      this.windBedFilter = null;
      this.windBedGain = null;
      this.windHowlLFilter = null;
      this.windHowlLGain = null;
      this.windHowlRFilter = null;
      this.windHowlRGain = null;
      this.windAirFilter = null;
      this.windAirGain = null;

      // 공용 노이즈 버퍼 및 돌풍 스케줄러
      this.sharedPinkBuffer = null;
      this.gustTimerId = null;

      // 모닥불 MP3 듀얼 덱 크로스페이드 상태
      this.fireDecks = [];
      this.fireDecksReady = false;
      this.activeFireDeck = 0;
      this.isCrossfading = false;
      this.fireMasterEnvelope = 0;
      this.fireTargetEnvelope = 0;
      this.fireEnvelopeRate = 1 / 0.8;
      this.fireTickTimerId = null;

      // 눈 상호작용 효과음 스로틀
      this.lastSfxTime = 0;
    }

    /**
     * 사용자 제스처 시점에 오디오 컨텍스트 및 바람 합성 그래프 초기화
     */
    _ensureContext() {
      if (this.initialized) return true;

      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return false;

      try {
        this.ctx = new AudioCtx();
      } catch (e) {
        return false;
      }

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;

      this.preMaster = this.ctx.createGain();
      this.preMaster.gain.value = 1.0;
      this.preMaster.connect(this.masterGain);

      this._setupReverbBus();
      this._connectOutputChain();

      this.sharedPinkBuffer = this._createNoiseBuffer(8, "pink");
      this._setupWindLayers();

      this.initialized = true;
      this._applyThemeTone(this.theme);
      return true;
    }

    /**
     * 스트리밍 HTMLAudioElement 2개로 모닥불 듀얼 덱 구성 (file:// 및 대용량 30분 MP3 안전)
     */
    _ensureFireDecks() {
      if (this.fireDecksReady) return true;
      if (typeof global.Audio !== "function") return false;

      const self = this;
      const decks = [0, 1].map(function (deckIndex) {
        const audio = new global.Audio(FIRE_AUDIO_SRC);
        audio.preload = "metadata";
        audio.loop = false;
        audio.volume = 0;

        // 크로스페이드를 놓친 비정상 종료 시 즉시 대기 덱으로 이어 재생하는 안전 폴백
        if (typeof audio.addEventListener === "function") {
          audio.addEventListener("ended", function () {
            if (self.muted || self.fireVolume <= 0.01) return;
            if (deckIndex !== self.activeFireDeck) return;
            self._swapToStandbyDeck();
          });
        }
        return audio;
      });

      this.fireDecks = decks;
      this.fireDecksReady = true;
      this.activeFireDeck = 0;
      this.isCrossfading = false;
      return true;
    }

    _safePlayDeck(deck) {
      if (!deck || typeof deck.play !== "function") return;
      try {
        const res = deck.play();
        if (res && typeof res.catch === "function") {
          res.catch(function () {});
        }
      } catch (e) {
        // 자동재생 제한 등 예외 무시
      }
    }

    _safePauseDeck(deck, resetTime) {
      if (!deck) return;
      try {
        if (typeof deck.pause === "function") {
          deck.pause();
        }
        deck.volume = 0;
        if (resetTime) {
          deck.currentTime = 0;
        }
      } catch (e) {
        // 무시
      }
    }

    _safeSetCurrentTime(deck, seconds) {
      if (!deck) return;
      try {
        deck.currentTime = seconds;
      } catch (e) {
        // 메타데이터 로드 전 예외 무시
      }
    }

    _clamp01(v) {
      return Math.max(0, Math.min(1, v));
    }

    /**
     * 대기 덱으로 즉시 전환 (크로스페이드 완료 또는 ended 안전 폴백 시)
     */
    _swapToStandbyDeck() {
      if (!this.fireDecksReady || this.fireDecks.length < 2) return;
      const oldIdx = this.activeFireDeck;
      const nextIdx = 1 - oldIdx;
      const oldDeck = this.fireDecks[oldIdx];
      const nextDeck = this.fireDecks[nextIdx];

      this._safePauseDeck(oldDeck, true);
      this.activeFireDeck = nextIdx;
      this.isCrossfading = false;

      if (nextDeck.paused) {
        const dur = nextDeck.duration;
        const offset = Number.isFinite(dur) && dur > 15 ? FIRE_LOOP_START_OFFSET : 0;
        this._safeSetCurrentTime(nextDeck, offset);
        this._safePlayDeck(nextDeck);
      }
    }

    _startFirePlayback() {
      if (!this._ensureFireDecks()) return;
      const activeDeck = this.fireDecks[this.activeFireDeck];
      if (activeDeck && activeDeck.paused) {
        this._safePlayDeck(activeDeck);
      }
      this.fireTargetEnvelope = 1;
      this.fireEnvelopeRate = 1 / 0.8;
      this._startFireTick();
    }

    _fadeOutAndStopFire() {
      if (!this.fireDecksReady) return;
      this.fireTargetEnvelope = 0;
      this.fireEnvelopeRate = 1 / 0.45;
      if (this.fireMasterEnvelope <= 0.001) {
        this._pauseAllFireDecks();
      } else {
        this._startFireTick();
      }
    }

    _pauseAllFireDecks() {
      this._stopFireTick();
      this.isCrossfading = false;
      this.fireMasterEnvelope = 0;
      for (let i = 0; i < this.fireDecks.length; i++) {
        this._safePauseDeck(this.fireDecks[i], false);
      }
    }

    _startFireTick() {
      if (this.fireTickTimerId !== null) return;
      this.fireTickTimerId = global.setInterval(() => {
        this._tickFireLoop(FIRE_TICK_MS / 1000);
      }, FIRE_TICK_MS);
      // 즉시 1회 반영
      this._tickFireLoop(0);
    }

    _stopFireTick() {
      if (this.fireTickTimerId !== null) {
        global.clearInterval(this.fireTickTimerId);
        this.fireTickTimerId = null;
      }
    }

    /**
     * 매 50ms마다 모닥불 마스터 페이드와 5초 Equal-Power 크로스페이드 루프 갱신
     */
    _tickFireLoop(dtSec) {
      if (!this.fireDecksReady || this.fireDecks.length < 2) return;

      // 1. 마스터 엔벨로프 부드러운 페이드 인/아웃 보간
      if (dtSec > 0) {
        const diff = this.fireTargetEnvelope - this.fireMasterEnvelope;
        const step = this.fireEnvelopeRate * dtSec;
        if (Math.abs(diff) <= step) {
          this.fireMasterEnvelope = this.fireTargetEnvelope;
        } else {
          this.fireMasterEnvelope += diff > 0 ? step : -step;
        }
      }

      const shouldStop = this.fireTargetEnvelope === 0 && this.fireMasterEnvelope <= 0.001;
      if (shouldStop) {
        this._pauseAllFireDecks();
        return;
      }

      const activeIdx = this.activeFireDeck;
      const standbyIdx = 1 - activeIdx;
      const activeDeck = this.fireDecks[activeIdx];
      const standbyDeck = this.fireDecks[standbyIdx];

      const dur = activeDeck.duration;
      const curTime = activeDeck.currentTime || 0;
      const canCrossfade =
        Number.isFinite(dur) &&
        dur > FIRE_CROSSFADE_SEC * 2 &&
        !activeDeck.paused;

      let outGain = 1;
      let inGain = 0;

      if (canCrossfade) {
        const remaining = dur - curTime;
        if (remaining <= FIRE_CROSSFADE_SEC) {
          // 5초 전 도달 시 대기 덱을 초반 오프셋부터 시작해 Equal-Power 교차 페이드
          if (!this.isCrossfading) {
            this.isCrossfading = true;
            const offset = dur > 15 ? FIRE_LOOP_START_OFFSET : 0;
            this._safeSetCurrentTime(standbyDeck, offset);
            standbyDeck.volume = 0;
            this._safePlayDeck(standbyDeck);
          }

          const progress = this._clamp01((FIRE_CROSSFADE_SEC - remaining) / FIRE_CROSSFADE_SEC);
          outGain = Math.cos(progress * Math.PI * 0.5);
          inGain = Math.sin(progress * Math.PI * 0.5);

          if (progress >= 0.99 || remaining <= 0.12) {
            this._swapToStandbyDeck();
            const level = this._clamp01(
              this.fireVolume * this.fadeMultiplier * this.fireMasterEnvelope
            );
            this.fireDecks[this.activeFireDeck].volume = level;
            return;
          }
        }
      }

      const targetFireLevel = this._clamp01(
        this.fireVolume * this.fadeMultiplier * this.fireMasterEnvelope
      );
      activeDeck.volume = this._clamp01(targetFireLevel * outGain);
      standbyDeck.volume = this.isCrossfading ? this._clamp01(targetFireLevel * inGain) : 0;
    }

    /**
     * 따뜻한 야외/실내 깊이감을 주는 0.45초 스테레오 임펄스 응답 잔향 버스
     */
    _setupReverbBus() {
      if (typeof this.ctx.createConvolver !== "function") return;
      try {
        const irSeconds = 0.45;
        const length = Math.floor(this.ctx.sampleRate * irSeconds);
        const irBuffer = this.ctx.createBuffer(2, length, this.ctx.sampleRate);

        for (let ch = 0; ch < 2; ch++) {
          const data = irBuffer.getChannelData(ch);
          let lp = 0;
          for (let i = 0; i < length; i++) {
            const t = i / length;
            const env = Math.pow(1 - t, 2.8);
            const white = (Math.random() * 2 - 1) * env;
            lp = lp * 0.72 + white * 0.28;
            data[i] = lp * 0.55;
          }
        }

        const convolver = this.ctx.createConvolver();
        convolver.buffer = irBuffer;

        const reverbLowpass = this.ctx.createBiquadFilter();
        reverbLowpass.type = "lowpass";
        reverbLowpass.frequency.value = 1900;

        this.reverbSend = this.ctx.createGain();
        this.reverbSend.gain.value = 0.22;

        this.preMaster.connect(this.reverbSend);
        this.reverbSend.connect(convolver);
        convolver.connect(reverbLowpass);
        reverbLowpass.connect(this.masterGain);
      } catch (e) {
        this.reverbSend = null;
      }
    }

    _connectOutputChain() {
      if (typeof this.ctx.createDynamicsCompressor === "function") {
        try {
          const comp = this.ctx.createDynamicsCompressor();
          comp.threshold.value = -14;
          comp.knee.value = 18;
          comp.ratio.value = 3.5;
          comp.attack.value = 0.015;
          comp.release.value = 0.2;
          this.masterGain.connect(comp);
          comp.connect(this.ctx.destination);
          return;
        } catch (e) {
          // 직결 폴백
        }
      }
      this.masterGain.connect(this.ctx.destination);
    }

    _createNoiseBuffer(seconds, mode) {
      const sampleRate = this.ctx.sampleRate;
      const length = Math.floor(sampleRate * seconds);
      const buffer = this.ctx.createBuffer(2, length, sampleRate);
      const fadeSamples = Math.floor(sampleRate * 0.5);

      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        let lastBrown = 0;

        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.095;
          b6 = white * 0.115926;

          lastBrown = (lastBrown + 0.022 * white) / 1.022;
          const brown = lastBrown * 3.1;

          if (mode === "brown") {
            data[i] = brown;
          } else if (mode === "hybrid") {
            data[i] = brown * 0.6 + pink * 0.45;
          } else {
            data[i] = pink;
          }
        }

        for (let i = 0; i < fadeSamples; i++) {
          const t = i / fadeSamples;
          const tailIdx = length - fadeSamples + i;
          data[i] = data[i] * t + data[tailIdx] * (1 - t);
        }
      }

      return buffer;
    }

    _connectWithPan(node, panValue, destination) {
      if (typeof this.ctx.createStereoPanner === "function") {
        const panner = this.ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, panValue));
        node.connect(panner);
        panner.connect(destination);
        return panner;
      }
      node.connect(destination);
      return null;
    }

    /**
     * 겨울 밤바람 3중 레이어 (저역 대기 + 좌/우 공명 하울 + 차가운 공기결)
     */
    _setupWindLayers() {
      this.windBus = this.ctx.createGain();
      this.windBus.gain.value = this.windVolume;
      this.windBus.connect(this.preMaster);

      const hybridBuffer = this._createNoiseBuffer(8, "hybrid");

      const bedSrc = this.ctx.createBufferSource();
      bedSrc.buffer = hybridBuffer;
      bedSrc.loop = true;

      this.windBedFilter = this.ctx.createBiquadFilter();
      this.windBedFilter.type = "lowpass";
      this.windBedFilter.frequency.value = 210;
      this.windBedFilter.Q.value = 0.7;

      this.windBedGain = this.ctx.createGain();
      this.windBedGain.gain.value = 0.36;

      const bedLfo = this.ctx.createOscillator();
      bedLfo.type = "sine";
      bedLfo.frequency.value = 0.045;
      const bedLfoDepth = this.ctx.createGain();
      bedLfoDepth.gain.value = 65;
      bedLfo.connect(bedLfoDepth);
      bedLfoDepth.connect(this.windBedFilter.frequency);

      bedSrc.connect(this.windBedFilter);
      this.windBedFilter.connect(this.windBedGain);
      this.windBedGain.connect(this.windBus);
      bedSrc.start();
      bedLfo.start();

      const howlL = this._createHowlChannel(390, 3.6, 0.065, -0.45, 0.17);
      this.windHowlLFilter = howlL.filter;
      this.windHowlLGain = howlL.gain;

      const howlR = this._createHowlChannel(540, 4.1, 0.105, 0.45, 0.14);
      this.windHowlRFilter = howlR.filter;
      this.windHowlRGain = howlR.gain;

      if (howlL.panner && howlR.panner) {
        const panLfo = this.ctx.createOscillator();
        panLfo.type = "sine";
        panLfo.frequency.value = 0.055;
        const panDepthL = this.ctx.createGain();
        panDepthL.gain.value = 0.35;
        const panDepthR = this.ctx.createGain();
        panDepthR.gain.value = -0.35;
        panLfo.connect(panDepthL);
        panLfo.connect(panDepthR);
        panDepthL.connect(howlL.panner.pan);
        panDepthR.connect(howlR.panner.pan);
        panLfo.start();
      }

      const airSrc = this.ctx.createBufferSource();
      airSrc.buffer = this.sharedPinkBuffer;
      airSrc.loop = true;

      this.windAirFilter = this.ctx.createBiquadFilter();
      this.windAirFilter.type = "bandpass";
      this.windAirFilter.frequency.value = 1850;
      this.windAirFilter.Q.value = 0.85;

      this.windAirGain = this.ctx.createGain();
      this.windAirGain.gain.value = 0.04;

      airSrc.connect(this.windAirFilter);
      this.windAirFilter.connect(this.windAirGain);
      this.windAirGain.connect(this.windBus);
      airSrc.start();
    }

    _createHowlChannel(baseFreq, qVal, lfoHz, initialPan, baseGain) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.sharedPinkBuffer;
      src.loop = true;
      src.loopStart = Math.random() * 2.5;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = baseFreq;
      filter.Q.value = qVal;

      const gain = this.ctx.createGain();
      gain.gain.value = baseGain;

      const freqLfo = this.ctx.createOscillator();
      freqLfo.type = "sine";
      freqLfo.frequency.value = lfoHz;
      const freqDepth = this.ctx.createGain();
      freqDepth.gain.value = baseFreq * 0.28;
      freqLfo.connect(freqDepth);
      freqDepth.connect(filter.frequency);

      const ampLfo = this.ctx.createOscillator();
      ampLfo.type = "sine";
      ampLfo.frequency.value = lfoHz * 1.37;
      const ampDepth = this.ctx.createGain();
      ampDepth.gain.value = baseGain * 0.42;
      ampLfo.connect(ampDepth);
      ampDepth.connect(gain.gain);

      src.connect(filter);
      filter.connect(gain);
      const panner = this._connectWithPan(gain, initialPan, this.windBus);

      src.start();
      freqLfo.start();
      ampLfo.start();
      return { filter: filter, gain: gain, panner: panner };
    }

    _scheduleWindGust() {
      this._stopGustScheduler();
      if (this.muted || !this.initialized || this.windVolume <= 0.01) return;

      const minDelay = this.windIntensity > 0.6 ? 1800 : 4800;
      const spanDelay = this.windIntensity > 0.6 ? 3000 : 7200;
      const nextDelay = minDelay + Math.random() * spanDelay;
      this.gustTimerId = global.setTimeout(() => {
        if (this.muted || !this.initialized || this.windVolume <= 0.01) return;
        this._triggerWindGust();
        this._scheduleWindGust();
      }, nextDelay);
    }

    _stopGustScheduler() {
      if (this.gustTimerId !== null) {
        global.clearTimeout(this.gustTimerId);
        this.gustTimerId = null;
      }
    }

    _triggerWindGust() {
      if (!this.ctx || !this.sharedPinkBuffer || this.ctx.state !== "running") return;

      const now = this.ctx.currentTime;
      const attack = 1.5 + Math.random() * 1.3;
      const release = 2.2 + Math.random() * 2.0;
      const dur = attack + release;

      const src = this.ctx.createBufferSource();
      src.buffer = this.sharedPinkBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      const startFreq = (240 + this.windIntensity * 180) * this.windToneScale;
      const peakFreq = (480 + this.windIntensity * 420) * this.windToneScale;
      filter.frequency.setValueAtTime(startFreq, now);
      filter.frequency.linearRampToValueAtTime(peakFreq, now + attack);
      filter.frequency.linearRampToValueAtTime(startFreq * 0.85, now + dur);
      filter.Q.value = 2.8 + Math.random() * 1.6;

      const gain = this.ctx.createGain();
      const peakGain = (0.09 + this.windIntensity * 0.16) * this.windToneScale;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peakGain, now + attack);
      gain.gain.linearRampToValueAtTime(0.0001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      this._connectWithPan(gain, (Math.random() - 0.5) * 1.1, this.windBus);

      src.start(now, Math.random() * 2.0, dur + 0.05);
    }

    _applyThemeTone(themeId) {
      if (themeId === "window") {
        this.windToneScale = 0.72;
      } else if (themeId === "minimal") {
        this.windToneScale = 0.84;
      } else {
        this.windToneScale = 1.0;
      }

      if (!this.initialized || !this.ctx) return;
      const now = this.ctx.currentTime;
      this.windBedFilter.frequency.setTargetAtTime(
        (170 + this.windIntensity * 150) * this.windToneScale,
        now,
        0.5
      );
      this.windAirGain.gain.setTargetAtTime(
        (0.015 + this.windIntensity * 0.055) * this.windToneScale,
        now,
        0.5
      );
    }

    _applyGains(rampSeconds) {
      if (!this.initialized || !this.ctx) return;
      const now = this.ctx.currentTime;
      const ramp = rampSeconds || 0.25;

      const targetMaster = this.muted ? 0 : this.fadeMultiplier;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.linearRampToValueAtTime(targetMaster, now + ramp);

      const windTarget = this.windVolume * (0.42 + this.windIntensity * 0.58) * this.windToneScale;
      this.windBus.gain.setTargetAtTime(windTarget, now, 0.28);
    }

    /**
     * 음소거 상태 설정 (사용자 클릭/키 입력 시 호출)
     */
    async setMuted(nextMuted) {
      this.muted = Boolean(nextMuted);

      if (!this.muted) {
        const windOk = this._ensureContext();
        const fireOk = this._ensureFireDecks();

        if (!windOk && !fireOk) {
          this.muted = true;
          return false;
        }

        if (windOk && this.ctx.state === "suspended") {
          try {
            await this.ctx.resume();
          } catch (e) {
            // 바람 컨텍스트 재개 실패 시에도 모닥불 재생 시도
          }
        }

        if (windOk) {
          this._applyGains(0.8);
          this._scheduleWindGust();
        }
        if (fireOk && this.fireVolume > 0.01) {
          this._startFirePlayback();
        }
      } else {
        this._stopGustScheduler();
        if (this.initialized) {
          this._applyGains(0.45);
        }
        this._fadeOutAndStopFire();
      }

      return !this.muted;
    }

    async toggleMute() {
      return this.setMuted(!this.muted);
    }

    isMuted() {
      return this.muted;
    }

    setTheme(themeId) {
      this.theme = themeId || "streetlight";
      this._applyThemeTone(this.theme);
      if (this.initialized && !this.muted) {
        this._applyGains(0.4);
      }
    }

    setWindVolume(volume01) {
      this.windVolume = this._clamp01(Number(volume01) || 0);
      if (this.initialized) {
        this._applyGains(0.15);
        if (!this.muted && this.windVolume > 0.01 && this.gustTimerId === null) {
          this._scheduleWindGust();
        } else if (this.windVolume <= 0.01) {
          this._stopGustScheduler();
        }
      }
    }

    setFireVolume(volume01) {
      this.fireVolume = this._clamp01(Number(volume01) || 0);
      if (!this.muted) {
        if (this.fireVolume <= 0.01) {
          this._fadeOutAndStopFire();
        } else {
          this._startFirePlayback();
          this._tickFireLoop(0);
        }
      }
    }

    setWindIntensity(factor) {
      this.windIntensity = this._clamp01(Number(factor) || 0);
      if (!this.initialized || this.muted || !this.ctx) return;

      const now = this.ctx.currentTime;
      const tone = this.windToneScale;
      const blizzardBoost = Math.max(0, (this.windIntensity - 0.55) / 0.45);

      this.windBedFilter.frequency.setTargetAtTime(
        (170 + this.windIntensity * 185 + blizzardBoost * 90) * tone,
        now,
        0.4
      );
      this.windHowlLFilter.frequency.setTargetAtTime(
        (320 + this.windIntensity * 420 + blizzardBoost * 240) * tone,
        now,
        0.4
      );
      this.windHowlLFilter.Q.setTargetAtTime(3.6 + blizzardBoost * 2.4, now, 0.4);
      this.windHowlRFilter.frequency.setTargetAtTime(
        (440 + this.windIntensity * 440 + blizzardBoost * 240) * tone,
        now,
        0.4
      );
      this.windHowlRFilter.Q.setTargetAtTime(4.1 + blizzardBoost * 2.1, now, 0.4);
      this.windAirGain.gain.setTargetAtTime(
        (0.012 + this.windIntensity * 0.065 + blizzardBoost * 0.06) * tone,
        now,
        0.4
      );

      const windTarget =
        this.windVolume * (0.42 + this.windIntensity * 0.58 + blizzardBoost * 0.25) * tone;
      this.windBus.gain.setTargetAtTime(windTarget, now, 0.35);
    }

    setFadeMultiplier(multiplier) {
      this.fadeMultiplier = this._clamp01(Number(multiplier));
      if (this.initialized && !this.muted) {
        this._applyGains(0.2);
      }
      if (this.fireDecksReady && !this.muted) {
        this._tickFireLoop(0);
      }
    }

    /**
     * 눈 파편 타격("타타타탁")·붕괴·투척·착지 효과음 합성 재생
     */
    playSnowSfx(type, options) {
      if (
        this.muted ||
        !this.initialized ||
        !this.ctx ||
        this.ctx.state !== "running" ||
        !this.sharedPinkBuffer ||
        !this.preMaster
      ) {
        return;
      }

      const now = this.ctx.currentTime;
      if (now - this.lastSfxTime < 0.024) return;
      this.lastSfxTime = now;

      const opts = options || {};
      const pan = Math.max(-0.85, Math.min(0.85, Number(opts.pan) || 0));
      const combo = Math.max(1, Math.min(12, Number(opts.combo) || 1));

      if (type === "chip") {
        // 짧고 경쾌한 눈 깨짐 사운드 (연타할수록 피치 상승)
        const noiseSrc = this.ctx.createBufferSource();
        noiseSrc.buffer = this.sharedPinkBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.value = 1400 + combo * 145 + Math.random() * 240;
        filter.Q.value = 1.4;
        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.24, now + 0.005);
        nGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.068);
        noiseSrc.connect(filter);
        filter.connect(nGain);
        this._connectWithPan(nGain, pan, this.preMaster);
        noiseSrc.start(now, Math.random() * 4.0, 0.08);

        const osc = this.ctx.createOscillator();
        osc.type = "triangle";
        const baseFreq = 185 + combo * 18;
        osc.frequency.setValueAtTime(baseFreq, now);
        osc.frequency.exponentialRampToValueAtTime(72, now + 0.055);
        const oGain = this.ctx.createGain();
        oGain.gain.setValueAtTime(0.16, now);
        oGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.06);
        osc.connect(oGain);
        this._connectWithPan(oGain, pan, this.preMaster);
        osc.start(now);
        osc.stop(now + 0.065);
      } else if (type === "shatter") {
        // 완전히 무너지며 눈가루가 사방으로 터지는 소리
        const noiseSrc = this.ctx.createBufferSource();
        noiseSrc.buffer = this.sharedPinkBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.setValueAtTime(1050, now);
        filter.frequency.exponentialRampToValueAtTime(380, now + 0.24);
        filter.Q.value = 0.85;
        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.34, now + 0.01);
        nGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.25);
        noiseSrc.connect(filter);
        filter.connect(nGain);
        this._connectWithPan(nGain, pan, this.preMaster);
        noiseSrc.start(now, Math.random() * 4.0, 0.27);

        const osc = this.ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(145, now);
        osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
        const oGain = this.ctx.createGain();
        oGain.gain.setValueAtTime(0.24, now);
        oGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.15);
        osc.connect(oGain);
        this._connectWithPan(oGain, pan, this.preMaster);
        osc.start(now);
        osc.stop(now + 0.16);
      } else if (type === "throw") {
        // 가벼운 눈덩이 투척 바람 소리
        const noiseSrc = this.ctx.createBufferSource();
        noiseSrc.buffer = this.sharedPinkBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.setValueAtTime(620, now);
        filter.frequency.linearRampToValueAtTime(1480, now + 0.045);
        filter.frequency.linearRampToValueAtTime(840, now + 0.11);
        filter.Q.value = 1.6;
        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.14, now + 0.025);
        nGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.115);
        noiseSrc.connect(filter);
        filter.connect(nGain);
        this._connectWithPan(nGain, pan, this.preMaster);
        noiseSrc.start(now, Math.random() * 4.0, 0.13);
      } else if (type === "splat") {
        // 묵직한 눈덩이 퍽 착지음
        const noiseSrc = this.ctx.createBufferSource();
        noiseSrc.buffer = this.sharedPinkBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.setValueAtTime(920, now);
        filter.frequency.exponentialRampToValueAtTime(420, now + 0.1);
        filter.Q.value = 1.0;
        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.22, now + 0.008);
        nGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.115);
        noiseSrc.connect(filter);
        filter.connect(nGain);
        this._connectWithPan(nGain, pan, this.preMaster);
        noiseSrc.start(now, Math.random() * 4.0, 0.13);

        const osc = this.ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(128, now);
        osc.frequency.exponentialRampToValueAtTime(48, now + 0.075);
        const oGain = this.ctx.createGain();
        oGain.gain.setValueAtTime(0.2, now);
        oGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.085);
        osc.connect(oGain);
        this._connectWithPan(oGain, pan, this.preMaster);
        osc.start(now);
        osc.stop(now + 0.09);
      }
    }
  }

  SnowGaze.AudioEngine = AudioEngine;
})(window);
