(function (global) {
  "use strict";

  const SnowGaze = (global.SnowGaze = global.SnowGaze || {});

  /**
   * Web Audio API 기반 다층 입체 겨울 밤바람 & 벽난로 장작불 ASMR 합성 엔진
   * 외부 음원 파일 없이 실시간으로 유기적인 공간감과 물리적 질감을 생성한다.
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

      // 마스터 및 잔향 버스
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

      // 장작불 레이어 노드
      this.fireBus = null;
      this.fireRumbleGain = null;
      this.fireFlameFilter = null;
      this.fireFlameGain = null;

      // 이벤트용 공유 버퍼
      this.sharedPinkBuffer = null;
      this.sharedBrownBuffer = null;
      this.crackleBuffer = null;
      this.sizzleBuffer = null;

      // 동적 이벤트 스케줄러 타이머
      this.fireTimerId = null;
      this.gustTimerId = null;
      this.subTimerIds = [];
    }

    /**
     * 사용자 제스처 시점에 오디오 컨텍스트 및 다층 합성 그래프 초기화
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

      // 마스터 게인 & 피크 방지 소프트 컴프레서
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;

      this.preMaster = this.ctx.createGain();
      this.preMaster.gain.value = 1.0;
      this.preMaster.connect(this.masterGain);

      this._setupReverbBus();
      this._connectOutputChain();

      // 공용 심리스 노이즈 버퍼 미리 생성
      this.sharedPinkBuffer = this._createNoiseBuffer(8, "pink");
      this.sharedBrownBuffer = this._createNoiseBuffer(7, "brown");

      this._setupWindLayers();
      this._setupFireLayers();
      this._prepareFireEventBuffers();

      this.initialized = true;
      this._applyThemeTone(this.theme);
      return true;
    }

    /**
     * 따뜻한 실내/야외 깊이감을 주는 0.45초 스테레오 임펄스 응답 잔향 버스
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
            // 고역이 부드럽게 감쇠되는 따뜻한 공간 반사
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

    /**
     * 마스터 출력에 소프트 컴프레서 연결 (미지원 시 직결 폴백)
     */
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
          // 폴백 직결
        }
      }
      this.masterGain.connect(this.ctx.destination);
    }

    /**
     * 심리스 루프용 스테레오 노이즈 버퍼 생성 ("pink" | "brown" | "hybrid")
     */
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

        // 루프 경계 이음새 제거용 크로스페이드
        for (let i = 0; i < fadeSamples; i++) {
          const t = i / fadeSamples;
          const tailIdx = length - fadeSamples + i;
          data[i] = data[i] * t + data[tailIdx] * (1 - t);
        }
      }

      return buffer;
    }

    /**
     * 패너 연결 헬퍼 (StereoPanner 미지원 브라우저 안전 처리)
     */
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
     * 1. 겨울 밤바람 3중 레이어 (저역 대기 + 좌/우 공명 하울 + 차가운 공기결)
     */
    _setupWindLayers() {
      this.windBus = this.ctx.createGain();
      this.windBus.gain.value = this.windVolume;
      this.windBus.connect(this.preMaster);

      const hybridBuffer = this._createNoiseBuffer(8, "hybrid");

      // 레이어 A: 깊은 밤대기 저역 웅성거림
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

      // 레이어 B: 좌/우를 스치며 공명하는 겨울 바람결 2채널
      const howlL = this._createHowlChannel(390, 3.6, 0.065, -0.45, 0.17);
      this.windHowlLFilter = howlL.filter;
      this.windHowlLGain = howlL.gain;

      const howlR = this._createHowlChannel(540, 4.1, 0.105, 0.45, 0.14);
      this.windHowlRFilter = howlR.filter;
      this.windHowlRGain = howlR.gain;

      // 좌우 공명 바람이 천천히 이동하는 패닝 LFO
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

      // 레이어 C: 차가운 겨울 공기/눈가루 고역 질감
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

    /**
     * 2. 벽난로 장작불 레이어 (깊은 화로 열기 + 일렁이는 불꽃 숨결)
     */
    _setupFireLayers() {
      this.fireBus = this.ctx.createGain();
      this.fireBus.gain.value = this.fireVolume;
      this.fireBus.connect(this.preMaster);

      // 레이어 A: 깊은 화로 열기 럼블
      const rumbleSrc = this.ctx.createBufferSource();
      rumbleSrc.buffer = this.sharedBrownBuffer;
      rumbleSrc.loop = true;

      const rumbleFilter = this.ctx.createBiquadFilter();
      rumbleFilter.type = "lowpass";
      rumbleFilter.frequency.value = 98;
      rumbleFilter.Q.value = 0.7;

      this.fireRumbleGain = this.ctx.createGain();
      this.fireRumbleGain.gain.value = 0.56;

      const rumbleLfo = this.ctx.createOscillator();
      rumbleLfo.type = "sine";
      rumbleLfo.frequency.value = 0.34;
      const rumbleDepth = this.ctx.createGain();
      rumbleDepth.gain.value = 0.1;
      rumbleLfo.connect(rumbleDepth);
      rumbleDepth.connect(this.fireRumbleGain.gain);

      rumbleSrc.connect(rumbleFilter);
      rumbleFilter.connect(this.fireRumbleGain);
      this.fireRumbleGain.connect(this.fireBus);
      rumbleSrc.start();
      rumbleLfo.start();

      // 레이어 B: 불꽃이 활활 날름거리는 중저역 숨결
      const flameSrc = this.ctx.createBufferSource();
      flameSrc.buffer = this.sharedPinkBuffer;
      flameSrc.loop = true;

      this.fireFlameFilter = this.ctx.createBiquadFilter();
      this.fireFlameFilter.type = "bandpass";
      this.fireFlameFilter.frequency.value = 285;
      this.fireFlameFilter.Q.value = 1.15;

      this.fireFlameGain = this.ctx.createGain();
      this.fireFlameGain.gain.value = 0.22;

      const flameLfo1 = this.ctx.createOscillator();
      flameLfo1.type = "sine";
      flameLfo1.frequency.value = 3.4;
      const flameDepth1 = this.ctx.createGain();
      flameDepth1.gain.value = 0.065;
      flameLfo1.connect(flameDepth1);
      flameDepth1.connect(this.fireFlameGain.gain);

      const flameLfo2 = this.ctx.createOscillator();
      flameLfo2.type = "sine";
      flameLfo2.frequency.value = 5.7;
      const flameDepth2 = this.ctx.createGain();
      flameDepth2.gain.value = 48;
      flameLfo2.connect(flameDepth2);
      flameDepth2.connect(this.fireFlameFilter.frequency);

      flameSrc.connect(this.fireFlameFilter);
      this.fireFlameFilter.connect(this.fireFlameGain);
      this.fireFlameGain.connect(this.fireBus);
      flameSrc.start();
      flameLfo1.start();
      flameLfo2.start();
    }

    /**
     * 장작 이벤트용 단발성 노이즈 버퍼 사전 생성
     */
    _prepareFireEventBuffers() {
      const sr = this.ctx.sampleRate;

      // 날카로운 타닥거림 버퍼 (42ms)
      const crackleLen = Math.floor(sr * 0.042);
      this.crackleBuffer = this.ctx.createBuffer(1, crackleLen, sr);
      const crackData = this.crackleBuffer.getChannelData(0);
      for (let i = 0; i < crackleLen; i++) {
        const env = Math.pow(1 - i / crackleLen, 2.6);
        crackData[i] = (Math.random() * 2 - 1) * env;
      }

      // 수액 시즐링 & 화염 후우웅용 부드러운 0.65초 버퍼
      const sizzleLen = Math.floor(sr * 0.65);
      this.sizzleBuffer = this.ctx.createBuffer(1, sizzleLen, sr);
      const sizData = this.sizzleBuffer.getChannelData(0);
      for (let i = 0; i < sizzleLen; i++) {
        sizData[i] = Math.random() * 2 - 1;
      }
    }

    /**
     * 스케줄러: 4종 장작 이벤트(미세 크래클, 나무 스냅, 수액 시즐링, 불길 숨결)
     */
    _scheduleFireEvent() {
      this._stopFireScheduler();
      if (this.muted || !this.initialized || this.fireVolume <= 0.01) return;

      const nextDelay = 85 + Math.random() * 340;
      this.fireTimerId = global.setTimeout(() => {
        if (this.muted || !this.initialized || this.fireVolume <= 0.01) return;

        const roll = Math.random();
        if (roll < 0.5) {
          this._triggerFineCrackle();
          // 32% 확률로 2~3회 연속 타다닥 군집(burst)
          if (Math.random() < 0.32) {
            const burstCount = 1 + Math.floor(Math.random() * 2);
            for (let b = 0; b < burstCount; b++) {
              const subId = global.setTimeout(() => {
                if (!this.muted && this.initialized && this.fireVolume > 0.01) {
                  this._triggerFineCrackle();
                }
              }, 24 + b * 36 + Math.random() * 28);
              this.subTimerIds.push(subId);
            }
          }
        } else if (roll < 0.7) {
          this._triggerWoodSnap();
        } else if (roll < 0.88) {
          this._triggerSapSizzle();
        } else {
          this._triggerFlameWhoosh();
        }

        this._scheduleFireEvent();
      }, nextDelay);
    }

    /**
     * 동적 돌풍 스케줄러 (5~13초마다 바람이 불어왔다 스쳐가는 자연 돌풍)
     */
    _scheduleWindGust() {
      this._stopGustScheduler();
      if (this.muted || !this.initialized || this.windVolume <= 0.01) return;

      // 블리자드 강풍일수록 더 자주 돌풍이 휘몰아치도록 간격 단축
      const minDelay = this.windIntensity > 0.6 ? 1800 : 4800;
      const spanDelay = this.windIntensity > 0.6 ? 3000 : 7200;
      const nextDelay = minDelay + Math.random() * spanDelay;
      this.gustTimerId = global.setTimeout(() => {
        if (this.muted || !this.initialized || this.windVolume <= 0.01) return;
        this._triggerWindGust();
        this._scheduleWindGust();
      }, nextDelay);
    }

    _stopFireScheduler() {
      if (this.fireTimerId !== null) {
        global.clearTimeout(this.fireTimerId);
        this.fireTimerId = null;
      }
      for (let i = 0; i < this.subTimerIds.length; i++) {
        global.clearTimeout(this.subTimerIds[i]);
      }
      this.subTimerIds.length = 0;
    }

    _stopGustScheduler() {
      if (this.gustTimerId !== null) {
        global.clearTimeout(this.gustTimerId);
        this.gustTimerId = null;
      }
    }

    /**
     * 장작 이벤트 1: 경쾌하고 맑은 불씨 타닥거림 (2400~6200Hz)
     */
    _triggerFineCrackle() {
      if (!this.ctx || !this.crackleBuffer || this.ctx.state !== "running") return;

      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.crackleBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 2400 + Math.random() * 3800;
      filter.Q.value = 2.4 + Math.random() * 3.2;

      const gain = this.ctx.createGain();
      const peak = 0.09 + Math.random() * 0.22;
      const dur = 0.014 + Math.random() * 0.022;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.0025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      this._connectWithPan(gain, (Math.random() - 0.5) * 1.1, this.fireBus);

      src.start(now);
      src.stop(now + dur + 0.01);
    }

    /**
     * 장작 이벤트 2: 나무 결이 갈라지며 쪼개지는 묵직한 "딱!" 스냅
     */
    _triggerWoodSnap() {
      if (!this.ctx || !this.crackleBuffer || this.ctx.state !== "running") return;

      const now = this.ctx.currentTime;
      const pan = (Math.random() - 0.5) * 0.85;

      // 저중역 나무 몸통 울림 (피치 급강하)
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(420 + Math.random() * 180, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.024);

      const oscGain = this.ctx.createGain();
      oscGain.gain.setValueAtTime(0.0001, now);
      oscGain.gain.exponentialRampToValueAtTime(0.2 + Math.random() * 0.12, now + 0.002);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

      osc.connect(oscGain);
      this._connectWithPan(oscGain, pan, this.fireBus);
      osc.start(now);
      osc.stop(now + 0.032);

      // 중역 나무 파열음 결합
      const src = this.ctx.createBufferSource();
      src.buffer = this.crackleBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1100 + Math.random() * 1400;
      filter.Q.value = 1.8;

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.0001, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.24, now + 0.002);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);

      src.connect(filter);
      filter.connect(noiseGain);
      this._connectWithPan(noiseGain, pan, this.fireBus);
      src.start(now);
      src.stop(now + 0.045);
    }

    /**
     * 장작 이벤트 3: 나무 수액이 끓으며 새어 나오는 "치이익~" 시즐링
     */
    _triggerSapSizzle() {
      if (!this.ctx || !this.sizzleBuffer || this.ctx.state !== "running") return;

      const now = this.ctx.currentTime;
      const dur = 0.1 + Math.random() * 0.16;
      const src = this.ctx.createBufferSource();
      src.buffer = this.sizzleBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 3800 + Math.random() * 3400;
      filter.Q.value = 2.8;

      const gain = this.ctx.createGain();
      const peak = 0.035 + Math.random() * 0.055;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + dur * 0.35);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      this._connectWithPan(gain, (Math.random() - 0.5) * 0.9, this.fireBus);

      src.start(now, Math.random() * 0.25, dur + 0.02);
    }

    /**
     * 장작 이벤트 4: 불길이 솟아오르는 따뜻한 "후우웅~" 화염 숨결
     */
    _triggerFlameWhoosh() {
      if (!this.ctx || !this.sizzleBuffer || this.ctx.state !== "running") return;

      const now = this.ctx.currentTime;
      const dur = 0.26 + Math.random() * 0.32;
      const src = this.ctx.createBufferSource();
      src.buffer = this.sizzleBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(180, now);
      filter.frequency.linearRampToValueAtTime(380 + Math.random() * 140, now + dur * 0.45);
      filter.frequency.linearRampToValueAtTime(160, now + dur);
      filter.Q.value = 1.4;

      const gain = this.ctx.createGain();
      const peak = 0.09 + Math.random() * 0.09;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + dur * 0.4);
      gain.gain.linearRampToValueAtTime(0.0001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      this._connectWithPan(gain, (Math.random() - 0.5) * 0.45, this.fireBus);

      src.start(now, 0, dur + 0.02);
    }

    /**
     * 동적 돌풍 이벤트: 3~6초 동안 공명 피치가 스쳐 지나가는 자연 돌풍
     */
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

    /**
     * 테마별 음향 톤 조정 (창가: 실내 유리창 차음 감쇠, 야외: 탁 트인 공명)
     */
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

    /**
     * 현재 마스터/개별 게인을 부드럽게 목표치로 램핑
     */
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

      const fireTarget = this.fireVolume * 0.92;
      this.fireBus.gain.setTargetAtTime(fireTarget, now, 0.2);
    }

    /**
     * 음소거 상태 설정 (사용자 클릭/키 입력 시 호출)
     */
    async setMuted(nextMuted) {
      this.muted = Boolean(nextMuted);

      if (!this.muted) {
        if (!this._ensureContext()) {
          this.muted = true;
          return false;
        }
        if (this.ctx.state === "suspended") {
          try {
            await this.ctx.resume();
          } catch (e) {
            return false;
          }
        }
        this._applyGains(0.8);
        this._scheduleFireEvent();
        this._scheduleWindGust();
      } else {
        this._stopFireScheduler();
        this._stopGustScheduler();
        if (this.initialized) {
          this._applyGains(0.45);
        }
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
      this.windVolume = Math.max(0, Math.min(1, Number(volume01) || 0));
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
      this.fireVolume = Math.max(0, Math.min(1, Number(volume01) || 0));
      if (this.initialized) {
        this._applyGains(0.15);
        if (!this.muted && this.fireVolume > 0.01 && this.fireTimerId === null) {
          this._scheduleFireEvent();
        } else if (this.fireVolume <= 0.01) {
          this._stopFireScheduler();
        }
      }
    }

    /**
     * 눈 물리 엔진의 실시간 바람 강도에 맞춰 다층 바람 필터/게인 연동
     */
    setWindIntensity(factor) {
      this.windIntensity = Math.max(0, Math.min(1, Number(factor) || 0));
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

    /**
     * 수면 타이머 종료 직전 페이드아웃 배율 설정 (0 ~ 1)
     */
    setFadeMultiplier(multiplier) {
      this.fadeMultiplier = Math.max(0, Math.min(1, Number(multiplier)));
      if (this.initialized && !this.muted) {
        this._applyGains(0.2);
      }
    }
  }

  SnowGaze.AudioEngine = AudioEngine;
})(window);
