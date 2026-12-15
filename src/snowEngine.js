(function (global) {
  "use strict";

  const SnowGaze = (global.SnowGaze = global.SnowGaze || {});

  const SCARF_COLORS = ["#c84b31", "#d9822b", "#2d6a4f", "#3b6ea5"];
  const HAT_TYPES = ["tophat", "beanie", "none"];

  /**
   * 다층 입체 눈송이 물리 엔진, 블리자드 바람(좌/우), 눈덩이 굴리기/던지기, 눈사람 생성 & 정규화 적설 렌더러
   */
  class SnowEngine {
    constructor() {
      this.width = 0;
      this.height = 0;

      // 사용자 설정 값
      this.snowAmount = 55; // 10 ~ 100
      this.windStrength = 28; // 0 ~ 100
      this.windDirection = 1; // -1(왼쪽) | 1(오른쪽)
      this.accumulationSpeed = 1.0; // 0.2 ~ 5.0
      this.accumulationEnabled = true;
      this.unlimitedAccumulation = false;
      this.mouseInteractive = true;
      this.reducedMotion = false;

      // 파티클, 눈덩이/눈사람 오브젝트 및 정규화 바닥 적설 표면
      this.flakes = [];
      this.kickParticles = [];
      this.snowChunks = [];
      this.snowSplats = [];
      this.placedBalls = [];
      this.snowmen = [];
      this.thrownBalls = [];
      this.rollingBall = null;
      this.pendingBallPick = null;
      this.pendingSnowmanPick = null;
      this.draggingSnowman = null;
      this.aimThrow = null;
      this.targetCount = 240;
      this.groundSurface = this._createSurface(160);
      this.currentWindFactor = 0.25;

      // 마우스/터치 상호작용 및 연타/효과음 상태
      this.pointer = {
        x: -9999,
        y: -9999,
        vx: 0,
        vy: 0,
        active: false,
        lastMoveTime: 0
      };
      this.pointerHistory = [];
      this.rapidTapCombo = 0;
      this.lastRapidTapTime = 0;
      this.lastActionConsumedClick = false;
      this.sfxHandler = null;

      // 눈송이 스프라이트 캐시 생성
      this.whiteSprites = [];
      this.warmSprites = [];
      this._buildSpriteCache();
    }

    _createSurface(sampleCount) {
      const surface = {
        sampleCount: sampleCount,
        heights: new Float32Array(sampleCount),
        driftProfile: new Float32Array(sampleCount)
      };
      this._fillDriftProfile(surface.driftProfile);
      return surface;
    }

    _fillDriftProfile(profile) {
      const count = profile.length;
      if (count <= 0) return;

      const waves = [
        { freq: 1.5 + Math.random() * 1.2, phase: Math.random() * Math.PI * 2, amp: 0.22 },
        { freq: 3.1 + Math.random() * 1.8, phase: Math.random() * Math.PI * 2, amp: 0.16 },
        { freq: 5.7 + Math.random() * 2.5, phase: Math.random() * Math.PI * 2, amp: 0.1 },
        { freq: 9.2 + Math.random() * 3.5, phase: Math.random() * Math.PI * 2, amp: 0.06 }
      ];

      const mounds = [];
      for (let m = 0; m < 5; m++) {
        mounds.push({
          center: 0.1 + Math.random() * 0.8,
          sigma: 0.035 + Math.random() * 0.065,
          height: 0.22 + Math.random() * 0.32
        });
      }

      for (let i = 0; i < count; i++) {
        const t = count > 1 ? i / (count - 1) : 0.5;
        let val = 0.62;

        for (let w = 0; w < waves.length; w++) {
          val += Math.sin(t * Math.PI * 2 * waves[w].freq + waves[w].phase) * waves[w].amp;
        }

        for (let m = 0; m < mounds.length; m++) {
          const dist = (t - mounds[m].center) / mounds[m].sigma;
          val += Math.exp(-0.5 * dist * dist) * mounds[m].height;
        }

        if (t < 0.06) {
          val *= 0.72 + (t / 0.06) * 0.23;
        } else if (t > 0.94) {
          val *= 0.72 + ((1 - t) / 0.06) * 0.23;
        }

        profile[i] = Math.max(0.32, Math.min(1.35, val));
      }
    }

    _buildSpriteCache() {
      const whiteConfigs = [
        { size: 16, innerStop: 0.34, midStop: 0.66, color: "242, 248, 255" },
        { size: 24, innerStop: 0.24, midStop: 0.62, color: "235, 245, 255" },
        { size: 38, innerStop: 0.14, midStop: 0.56, color: "228, 240, 255" },
        { size: 58, innerStop: 0.06, midStop: 0.48, color: "222, 236, 255" }
      ];

      this.whiteSprites = whiteConfigs.map((cfg) =>
        this._createRadialSprite(cfg.size, cfg.innerStop, cfg.midStop, cfg.color)
      );

      const warmConfigs = [
        { size: 28, innerStop: 0.26, midStop: 0.6, color: "255, 224, 168" },
        { size: 52, innerStop: 0.1, midStop: 0.5, color: "255, 204, 128" }
      ];

      this.warmSprites = warmConfigs.map((cfg) =>
        this._createRadialSprite(cfg.size, cfg.innerStop, cfg.midStop, cfg.color)
      );
    }

    _createRadialSprite(size, innerStop, midStop, rgbString) {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const half = size * 0.5;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, "rgba(" + rgbString + ", 1)");
      grad.addColorStop(innerStop, "rgba(" + rgbString + ", 0.8)");
      grad.addColorStop(midStop, "rgba(" + rgbString + ", 0.2)");
      grad.addColorStop(1, "rgba(" + rgbString + ", 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      return canvas;
    }

    resize(width, height) {
      if (width <= 0 || height <= 0) return;

      const prevW = this.width;
      const prevH = this.height;
      const wasUninitialized = prevW <= 0 || prevH <= 0 || this.flakes.length === 0;

      this.width = width;
      this.height = height;
      this._recalculateTargetCount();

      if (wasUninitialized) {
        this.flakes = [];
        for (let i = 0; i < this.targetCount; i++) {
          this.flakes.push(this._createFlake(true));
        }
      } else {
        const scaleX = width / prevW;
        const scaleY = height / prevH;
        for (let i = 0; i < this.flakes.length; i++) {
          this.flakes[i].x *= scaleX;
          this.flakes[i].y *= scaleY;
        }
        for (let i = 0; i < this.kickParticles.length; i++) {
          this.kickParticles[i].x *= scaleX;
          this.kickParticles[i].y *= scaleY;
        }
        for (let i = 0; i < this.snowChunks.length; i++) {
          this.snowChunks[i].x *= scaleX;
          this.snowChunks[i].y *= scaleY;
        }
        for (let i = 0; i < this.snowSplats.length; i++) {
          this.snowSplats[i].x *= scaleX;
          this.snowSplats[i].y *= scaleY;
        }
        for (let i = 0; i < this.thrownBalls.length; i++) {
          this.thrownBalls[i].x *= scaleX;
          this.thrownBalls[i].y *= scaleY;
          if (this.thrownBalls[i].mode === "pov") {
            this.thrownBalls[i].startX *= scaleX;
            this.thrownBalls[i].startY *= scaleY;
            this.thrownBalls[i].targetX *= scaleX;
            this.thrownBalls[i].targetY *= scaleY;
          }
        }
        for (let i = 0; i < this.placedBalls.length; i++) {
          this.placedBalls[i].y = this._getSnowSurfaceY(this.placedBalls[i].u) - this.placedBalls[i].radius * 0.72;
        }
        if (this.rollingBall) {
          this.rollingBall.x *= scaleX;
          this.rollingBall.y *= scaleY;
          this.rollingBall.targetX *= scaleX;
          this.rollingBall.targetY *= scaleY;
        }
        if (this.draggingSnowman) {
          this.draggingSnowman.x *= scaleX;
          this.draggingSnowman.baseY *= scaleY;
        }
        this._syncFlakeCount();
      }
    }

    _recalculateTargetCount() {
      if (this.width <= 0 || this.height <= 0) return;
      const areaFactor = Math.min(1.65, Math.max(0.55, (this.width * this.height) / (1280 * 720)));
      const normalized = this.snowAmount / 100;
      const windBonus = this.windStrength > 60 ? 1 + ((this.windStrength - 60) / 40) * 0.25 : 1;
      const baseCount = (85 + normalized * 410) * windBonus;
      this.targetCount = Math.round(Math.min(760, Math.max(70, baseCount * areaFactor)));
    }

    _syncFlakeCount() {
      if (this.width <= 0 || this.height <= 0) return;
      while (this.flakes.length < this.targetCount) {
        this.flakes.push(this._createFlake(false));
      }
      if (this.flakes.length > this.targetCount) {
        this.flakes.length = this.targetCount;
      }
    }

    _createFlake(randomY) {
      const r = Math.random();
      let depth;
      if (r < 0.45) {
        depth = 0.15 + Math.random() * 0.28;
      } else if (r < 0.86) {
        depth = 0.43 + Math.random() * 0.34;
      } else {
        depth = 0.77 + Math.random() * 0.23;
      }

      const radius = 1.5 + depth * 5.2 + Math.random() * (depth > 0.77 ? 5.0 : 1.4);
      const speedY = 21 + depth * 86 + Math.random() * 18;
      const spriteIndex =
        depth < 0.35 ? 0 : depth < 0.65 ? 1 : depth < 0.84 ? 2 : 3;

      return {
        x: Math.random() * (this.width + 160) - 80,
        y: randomY
          ? Math.random() * this.height
          : -radius * 2 - Math.random() * Math.max(80, this.height * 0.35),
        depth: depth,
        radius: radius,
        speedY: speedY,
        driftPhase: Math.random() * Math.PI * 2,
        driftSpeed: 0.58 + Math.random() * 1.05,
        driftAmp: 10 + depth * 24,
        opacity: Math.min(0.92, 0.24 + depth * 0.62),
        spriteIndex: spriteIndex,
        vxOffset: 0,
        vyOffset: 0,
        lastVx: 0
      };
    }

    setSnowAmount(amount) {
      this.snowAmount = Math.max(10, Math.min(100, Number(amount) || 55));
      this._recalculateTargetCount();
      this._syncFlakeCount();
    }

    setWindStrength(strength) {
      this.windStrength = Math.max(0, Math.min(100, Number(strength) || 0));
      this._recalculateTargetCount();
      this._syncFlakeCount();
    }

    setWindDirection(dir) {
      this.windDirection = dir === "left" || dir === -1 ? -1 : 1;
    }

    setAccumulationSpeed(multiplier) {
      this.accumulationSpeed = Math.max(0.2, Math.min(5.0, Number(multiplier) || 1.0));
    }

    setAccumulationEnabled(enabled) {
      this.accumulationEnabled = Boolean(enabled);
    }

    setUnlimitedAccumulation(enabled) {
      this.unlimitedAccumulation = Boolean(enabled);
    }

    setMouseInteractive(enabled) {
      this.mouseInteractive = Boolean(enabled);
    }

    setReducedMotion(enabled) {
      this.reducedMotion = Boolean(enabled);
    }

    /**
     * 눈 상호작용 효과음 콜백 등록
     */
    setSfxHandler(fn) {
      this.sfxHandler = typeof fn === "function" ? fn : null;
    }

    _emitSfx(type, opts) {
      if (typeof this.sfxHandler === "function") {
        try {
          this.sfxHandler(type, opts || {});
        } catch (e) {
          // 효과음 콜백 오류 무시
        }
      }
    }

    /**
     * 직전 포인터 조작이 캔버스 클릭 UI 토글을 소비했는지 확인 후 초기화
     */
    consumeClickSuppressed() {
      const consumed = this.lastActionConsumedClick;
      this.lastActionConsumedClick = false;
      return consumed;
    }

    clearAccumulation() {
      this.groundSurface.heights.fill(0);
      this._fillDriftProfile(this.groundSurface.driftProfile);
      this.kickParticles.length = 0;
      this.snowChunks.length = 0;
      this.snowSplats.length = 0;
      this.placedBalls.length = 0;
      this.snowmen.length = 0;
      this.thrownBalls.length = 0;
      this.rollingBall = null;
      this.pendingBallPick = null;
      this.pendingSnowmanPick = null;
      this.draggingSnowman = null;
      this.aimThrow = null;
      this.rapidTapCombo = 0;
      this.lastRapidTapTime = 0;
      this.lastActionConsumedClick = false;
    }

    updatePointer(x, y, isActive) {
      const now = performance.now();
      if (this.pointer.active && isActive) {
        const dx = x - this.pointer.x;
        const dy = y - this.pointer.y;
        this.pointer.vx = Math.max(-380, Math.min(380, dx * 8));
        this.pointer.vy = Math.max(-280, Math.min(280, dy * 8));
      } else {
        this.pointer.vx = 0;
        this.pointer.vy = 0;
      }
      this.pointer.x = x;
      this.pointer.y = y;
      this.pointer.active = isActive;
      this.pointer.lastMoveTime = now;

      if (isActive) {
        this.pointerHistory.push({ x: x, y: y, t: now });
        const cutoff = now - 130;
        while (this.pointerHistory.length > 0 && this.pointerHistory[0].t < cutoff) {
          this.pointerHistory.shift();
        }
        if (this.pointerHistory.length > 14) {
          this.pointerHistory.shift();
        }
      } else {
        this.pointerHistory.length = 0;
      }
    }

    /**
     * 투포환 투척 방식: 마우스를 놓는 순간의 접선 방향 속도와 가속도를 바탕으로 발사 속도 계산
     */
    _getThrowVelocity() {
      if (this.pointerHistory.length < 2) {
        return {
          vx: this.pointer.vx,
          vy: this.pointer.vy
        };
      }

      const now = performance.now();
      let endIdx = this.pointerHistory.length - 1;
      if (now - this.pointerHistory[endIdx].t > 120) {
        return { vx: 0, vy: 0 };
      }

      // 놓기 직전 24ms 이내 1.5px 미만의 미세 정지 샘플 1개는 방향 왜곡 방지를 위해 무시
      if (endIdx >= 2) {
        const last = this.pointerHistory[endIdx];
        const prev = this.pointerHistory[endIdx - 1];
        if (Math.hypot(last.x - prev.x, last.y - prev.y) < 1.5 && last.t - prev.t < 24) {
          endIdx--;
        }
      }

      const pEnd = this.pointerHistory[endIdx];
      let midIdx = endIdx - 1;
      while (midIdx > 0 && pEnd.t - this.pointerHistory[midIdx].t < 28) {
        midIdx--;
      }

      const pMid = this.pointerHistory[midIdx];
      const recentDt = Math.max(0.016, (pEnd.t - pMid.t) / 1000);
      const recentVx = (pEnd.x - pMid.x) / recentDt;
      const recentVy = (pEnd.y - pMid.y) / recentDt;
      const recentSpeed = Math.hypot(recentVx, recentVy);

      // 직전 구간 대비 속도가 빨라지고 있으면 가속도 보너스 부여
      let accelBoost = 1;
      if (midIdx > 0) {
        let earlyIdx = midIdx - 1;
        while (earlyIdx > 0 && pMid.t - this.pointerHistory[earlyIdx].t < 28) {
          earlyIdx--;
        }
        const pEarly = this.pointerHistory[earlyIdx];
        const prevDt = Math.max(0.016, (pMid.t - pEarly.t) / 1000);
        const prevSpeed = Math.hypot((pMid.x - pEarly.x) / prevDt, (pMid.y - pEarly.y) / prevDt);
        accelBoost = 1 + Math.min(0.45, Math.max(0, recentSpeed - prevSpeed) / 900);
      }

      const staleMs = now - pEnd.t;
      const freshness = staleMs > 45 ? Math.max(0.2, 1 - (staleMs - 45) / 90) : 1;

      let vx = recentVx * accelBoost * freshness;
      let vy = recentVy * accelBoost * freshness;
      const speed = Math.hypot(vx, vy);
      const maxSpeed = 1350;
      if (speed > maxSpeed) {
        const scale = maxSpeed / speed;
        vx *= scale;
        vy *= scale;
      }
      return { vx: vx, vy: vy };
    }

    getCurrentWindFactor() {
      return this.currentWindFactor;
    }

    _getGroundMaxPx() {
      return Math.min(this.height * 0.11, Math.max(28, this.height * 0.085));
    }

    _getSnowSurfaceY(u) {
      const maxPx = this._getGroundMaxPx();
      const clampedU = Math.max(0, Math.min(1, u));
      const snowPx = this.accumulationEnabled
        ? this._sampleSurface(this.groundSurface, clampedU) * maxPx
        : 0;
      return Math.max(12, this.height - snowPx);
    }

    _getMaxAllowedNorm(profile) {
      if (this.unlimitedAccumulation) {
        return Math.max(1.0, this.height / Math.max(1, this._getGroundMaxPx()));
      }
      return Math.min(1.0, profile * 0.78);
    }

    _depositToSurface(surface, u, gainNorm) {
      const count = surface.sampleCount;
      const centerIdx = Math.max(0, Math.min(count - 1, Math.floor(u * (count - 1))));
      const spreadWeights = [0.22, 0.55, 1.0, 0.55, 0.22];

      for (let k = -2; k <= 2; k++) {
        const idx = centerIdx + k;
        if (idx < 0 || idx >= count) continue;

        const profile = surface.driftProfile[idx];
        const localMaxNorm = this._getMaxAllowedNorm(profile);
        const cur = surface.heights[idx];
        if (cur < localMaxNorm) {
          const damp = this.unlimitedAccumulation
            ? Math.max(0.25, 1 - cur / localMaxNorm)
            : 1 - cur / localMaxNorm;
          const add = gainNorm * spreadWeights[k + 2] * profile * damp;
          surface.heights[idx] = Math.min(localMaxNorm, cur + add);
        }
      }
    }

    _sampleSurface(surface, u) {
      const count = surface.sampleCount;
      const idx = Math.max(0, Math.min(count - 1, Math.floor(u * (count - 1))));
      return surface.heights[idx];
    }

    _smoothSurface(surface) {
      const h = surface.heights;
      const len = h.length;
      if (len < 3) return;

      const maxSlope = 0.028;
      const microSmooth = 0.032;

      for (let i = 1; i < len - 1; i++) {
        const leftDiff = h[i] - h[i - 1];
        if (leftDiff > maxSlope) {
          const flow = (leftDiff - maxSlope) * 0.3;
          h[i] -= flow;
          h[i - 1] += flow;
        }

        const rightDiff = h[i] - h[i + 1];
        if (rightDiff > maxSlope) {
          const flow = (rightDiff - maxSlope) * 0.3;
          h[i] -= flow;
          h[i + 1] += flow;
        }

        const avg = (h[i - 1] + h[i] * 2 + h[i + 1]) * 0.25;
        h[i] += (avg - h[i]) * microSmooth;
      }

      h[0] += (h[1] - h[0]) * 0.25;
      h[len - 1] += (h[len - 2] - h[len - 1]) * 0.25;
    }

    _spawnSnowPuff(x, y, vx, vy, radius, carryAmount) {
      if (this.kickParticles.length >= 240) {
        this.kickParticles.shift();
      }
      const life = carryAmount > 0 ? 1.1 + Math.random() * 0.8 : 0.55 + Math.random() * 0.75;
      this.kickParticles.push({
        x: x,
        y: y,
        vx: vx,
        vy: vy,
        radius: radius || 1.7 + Math.random() * 2.5,
        life: life,
        maxLife: life,
        carryAmount: carryAmount || 0,
        spriteIndex: Math.random() < 0.65 ? 0 : 1
      });
    }

    /**
     * 부서지는 눈 덩어리/파편 생성 (최대 180개)
     */
    _spawnSnowChunk(x, y, vx, vy, size, color) {
      if (this.snowChunks.length >= 180) {
        this.snowChunks.shift();
      }
      const life = 0.55 + Math.random() * 0.55;
      this.snowChunks.push({
        x: x,
        y: y,
        vx: vx,
        vy: vy,
        size: size || 3.2 + Math.random() * 4.2,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 14,
        life: life,
        maxLife: life,
        color: color || "#eef5ff"
      });
    }

    /**
     * 배경/화면에 남는 눈덩이 자국 생성 (최대 24개)
     */
    _spawnSnowSplat(x, y, radius) {
      if (this.snowSplats.length >= 24) {
        this.snowSplats.shift();
      }
      const drops = [];
      const dropCount = 5 + Math.floor(Math.random() * 3);
      for (let i = 0; i < dropCount; i++) {
        const ang = (Math.PI * 2 * i) / dropCount + (Math.random() - 0.5) * 0.45;
        drops.push({
          angle: ang,
          distRatio: 0.75 + Math.random() * 0.75,
          sizeRatio: 0.18 + Math.random() * 0.22
        });
      }
      this.snowSplats.push({
        x: x,
        y: y,
        radius: radius || 14 + Math.random() * 6,
        life: 3.4,
        maxLife: 3.4,
        drops: drops
      });
    }

    /**
     * 연타(타타타타탁) 콤보 카운터 갱신
     */
    _bumpTapCombo() {
      const now = performance.now();
      if (now - this.lastRapidTapTime <= 450) {
        this.rapidTapCombo = Math.min(12, this.rapidTapCombo + 1);
      } else {
        this.rapidTapCombo = 1;
      }
      this.lastRapidTapTime = now;
      return this.rapidTapCombo;
    }

    _getPointerPan(x) {
      if (this.width <= 0) return 0;
      return Math.max(-0.85, Math.min(0.85, (x / this.width - 0.5) * 1.5));
    }

    _carveSnowAt(x, radiusPx, power, pushDir) {
      if (!this.accumulationEnabled) return 0;
      const h = this.groundSurface.heights;
      const count = this.groundSurface.sampleCount;
      const radiusSamples = Math.max(3, Math.ceil((radiusPx / Math.max(1, this.width)) * count));
      const centerIdx = Math.max(0, Math.min(count - 1, Math.floor((x / Math.max(1, this.width)) * (count - 1))));

      let totalCarved = 0;
      for (let k = -radiusSamples; k <= radiusSamples; k++) {
        const idx = centerIdx + k;
        if (idx < 0 || idx >= count) continue;
        const falloff = Math.max(0, 1 - Math.abs(k) / (radiusSamples + 0.5));
        const carve = Math.min(h[idx], power * falloff);
        if (carve > 0) {
          h[idx] -= carve;
          totalCarved += carve;

          if (pushDir !== 0) {
            const pushIdx = idx + pushDir * Math.max(2, Math.round(radiusSamples * 0.85));
            if (pushIdx >= 0 && pushIdx < count) {
              const maxPushNorm = this.unlimitedAccumulation ? this._getMaxAllowedNorm(1) : 1.0;
              h[pushIdx] = Math.min(maxPushNorm, h[pushIdx] + carve * 0.35);
            }
          }
        }
      }
      return totalCarved;
    }

    /**
     * 놓여진 눈덩이 객체 생성 (내구도/균열/흔들림/눈 맞음 복구 상태 포함)
     */
    _createPlacedBall(u, y, radius, angle, extra) {
      const maxHp = Math.max(3, Math.min(6, Math.round(radius / 7)));
      const opts = extra || {};
      const cracks = Array.isArray(opts.cracks) ? opts.cracks : [];
      const hp = typeof opts.hp === "number" ? opts.hp : maxHp;
      const origRadius = typeof opts.origRadius === "number" ? Math.max(radius, opts.origRadius) : radius;
      return {
        u: u,
        y: y,
        vy: 0,
        radius: radius,
        origRadius: origRadius,
        angle: angle,
        settled: Boolean(opts.settled),
        maxHp: typeof opts.maxHp === "number" ? opts.maxHp : maxHp,
        hp: Math.max(1, hp),
        hitShake: 0,
        hitFlash: 0,
        lastHitTime: 0,
        healProgress: 0,
        healGlow: 0,
        healDelay: 0,
        cracks: cracks
      };
    }

    /**
     * 눈사람 객체에 내구도/균열/모자 탈락/눈 맞음 복구/낙하 상태 초기화
     */
    _initSnowmanStats(sm) {
      const hasTop = sm.topRadius > 0;
      const maxHp = hasTop ? 7 : 5;
      sm.maxHp = maxHp;
      sm.hp = maxHp;
      sm.origBaseRadius = sm.baseRadius;
      sm.origHeadRadius = sm.headRadius;
      sm.origTopRadius = sm.topRadius || 0;
      sm.dropY = 0;
      sm.dropVy = 0;
      sm.hitShake = 0;
      sm.hitFlash = 0;
      sm.lastHitTime = 0;
      sm.healProgress = 0;
      sm.healGlow = 0;
      sm.healDelay = 0;
      sm.hatDetached = false;
      sm.cracks = [];
      return sm;
    }

    _isSnowmanDamaged(sm) {
      return (
        sm.hp < (sm.maxHp || 5) ||
        (sm.cracks && sm.cracks.length > 0) ||
        Boolean(sm.hatDetached) ||
        sm.baseRadius < (sm.origBaseRadius || sm.baseRadius) - 0.15 ||
        ((sm.origTopRadius || 0) > 0 && (sm.topRadius || 0) <= 0)
      );
    }

    _isBallDamaged(ball) {
      return (
        ball.hp < (ball.maxHp || 3) ||
        (ball.cracks && ball.cracks.length > 0) ||
        ball.radius < (ball.origRadius || ball.radius) - 0.15
      );
    }

    /**
     * 내리는 눈송이가 손상된 눈사람에 닿았을 때 서서히 복구
     */
    _healSnowmanByFlake(sm, flake) {
      this._spawnSnowPuff(
        flake.x,
        flake.y,
        (Math.random() - 0.5) * 18,
        -10 - Math.random() * 14,
        1.2 + Math.random() * 1.1,
        0
      );
      sm.healGlow = Math.min(1, (sm.healGlow || 0) + 0.45);

      const origBase = sm.origBaseRadius || sm.baseRadius;
      const origHead = sm.origHeadRadius || sm.headRadius;
      const origTop = sm.origTopRadius || 0;
      if (sm.baseRadius < origBase) {
        sm.baseRadius = Math.min(origBase, sm.baseRadius + (origBase - sm.baseRadius) * 0.14);
      }
      if (sm.headRadius < origHead) {
        sm.headRadius = Math.min(origHead, sm.headRadius + (origHead - sm.headRadius) * 0.14);
      }
      if (sm.topRadius > 0 && origTop > 0 && sm.topRadius < origTop) {
        sm.topRadius = Math.min(origTop, sm.topRadius + (origTop - sm.topRadius) * 0.14);
      }

      sm.healProgress = (sm.healProgress || 0) + 0.24 + (flake.depth || 0.5) * 0.24;
      const maxHp = sm.maxHp || 5;
      while (sm.healProgress >= 1 && this._isSnowmanDamaged(sm)) {
        sm.healProgress -= 1;
        if (sm.hp < maxHp) {
          sm.hp = Math.min(maxHp, sm.hp + 1);
        }
        if (sm.cracks && sm.cracks.length > 0) {
          sm.cracks.splice(0, Math.min(3, sm.cracks.length));
        }
        if (sm.hatDetached && sm.hp > Math.ceil(maxHp * 0.5)) {
          sm.hatDetached = false;
        }
        if (origTop > 0 && (sm.topRadius || 0) <= 0 && sm.hp > Math.ceil(maxHp * 0.65)) {
          sm.topRadius = Math.max(6, origTop * 0.72);
        }
        if (sm.hp >= maxHp) {
          sm.baseRadius = origBase;
          sm.headRadius = origHead;
          sm.topRadius = origTop;
          sm.hatDetached = false;
          if (sm.cracks) sm.cracks.length = 0;
          sm.healProgress = 0;
          break;
        }
      }
    }

    /**
     * 내리는 눈송이가 손상된 바닥 눈덩이에 닿았을 때 서서히 복구
     */
    _healPlacedBallByFlake(ball, flake) {
      this._spawnSnowPuff(
        flake.x,
        flake.y,
        (Math.random() - 0.5) * 16,
        -8 - Math.random() * 12,
        1.1 + Math.random() * 1.0,
        0
      );
      ball.healGlow = Math.min(1, (ball.healGlow || 0) + 0.45);

      const origR = ball.origRadius || ball.radius;
      if (ball.radius < origR) {
        ball.radius = Math.min(origR, ball.radius + (origR - ball.radius) * 0.16);
      }

      ball.healProgress = (ball.healProgress || 0) + 0.26 + (flake.depth || 0.5) * 0.24;
      const maxHp = ball.maxHp || 3;
      while (ball.healProgress >= 1 && this._isBallDamaged(ball)) {
        ball.healProgress -= 1;
        if (ball.hp < maxHp) {
          ball.hp = Math.min(maxHp, ball.hp + 1);
        }
        if (ball.cracks && ball.cracks.length > 0) {
          ball.cracks.splice(0, Math.min(2, ball.cracks.length));
        }
        if (ball.hp >= maxHp) {
          ball.radius = origR;
          if (ball.cracks) ball.cracks.length = 0;
          ball.healProgress = 0;
          break;
        }
      }
    }

    /**
     * 좌표 (x, y) 위치의 눈사람 히트 테스트 (상단 → 머리 → 몸통 순)
     */
    _findSnowmanAt(x, y) {
      const margin = 12;
      for (let i = this.snowmen.length - 1; i >= 0; i--) {
        const sm = this.snowmen[i];
        const sx = sm.u * this.width;
        const baseR = sm.baseRadius;
        const headR = sm.headRadius;
        const topR = sm.topRadius || 0;

        const baseY = this._getSnowSurfaceY(sm.u) - baseR * 0.72 + (sm.dropY || 0);
        const midY = baseY - baseR * 0.75 - headR * 0.72;
        const topY = topR > 0 ? midY - headR * 0.75 - topR * 0.72 : midY;

        if (topR > 0) {
          const topX = sx + sm.tilt * 14;
          if (Math.hypot(x - topX, y - topY) <= topR + margin) {
            return { index: i, snowman: sm, part: "top", hitX: topX, hitY: topY };
          }
          const midX = sx + sm.tilt * 8;
          if (Math.hypot(x - midX, y - midY) <= headR + margin) {
            return { index: i, snowman: sm, part: "head", hitX: midX, hitY: midY };
          }
        } else {
          const headX = sx + sm.tilt * 10;
          if (Math.hypot(x - headX, y - midY) <= headR + margin) {
            return { index: i, snowman: sm, part: "head", hitX: headX, hitY: midY };
          }
        }

        if (Math.hypot(x - sx, y - baseY) <= baseR + margin) {
          return { index: i, snowman: sm, part: "base", hitX: sx, hitY: baseY };
        }
      }
      return null;
    }

    /**
     * 좌표 (x, y) 위치의 바닥 눈덩이 히트 테스트
     */
    _findPlacedBallAt(x, y, margin) {
      const pad = typeof margin === "number" ? margin : 14;
      for (let i = this.placedBalls.length - 1; i >= 0; i--) {
        const b = this.placedBalls[i];
        const bx = b.u * this.width;
        if (Math.hypot(x - bx, y - b.y) <= b.radius + pad) {
          return { index: i, ball: b };
        }
      }
      return null;
    }

    /**
     * 눈사람 연타/피격 시 균열, 크기 감소, 모자/파편 탈락, 완전 붕괴 처리
     */
    _damageSnowman(index, hitX, hitY, damage, impactVx) {
      const sm = this.snowmen[index];
      if (!sm) return false;

      const dmg = typeof damage === "number" ? damage : 1;
      const pushVx = typeof impactVx === "number" ? impactVx : 0;
      const combo = this._bumpTapCombo();
      const now = performance.now();
      const sx = sm.u * this.width;
      const fxX = typeof hitX === "number" ? hitX : sx;
      const fxY = typeof hitY === "number" ? hitY : this._getSnowSurfaceY(sm.u) - sm.baseRadius;

      sm.hp -= dmg;
      sm.hitShake = 1;
      sm.hitFlash = 1;
      sm.lastHitTime = now;
      sm.healDelay = 0.6;
      sm.healProgress = (sm.healProgress || 0) * 0.25;

      const hpRatio = Math.max(0, sm.hp / Math.max(1, sm.maxHp || 5));
      const parts = sm.topRadius > 0 ? ["base", "head", "top"] : ["base", "head"];
      const crackCount = 2 + Math.floor(Math.random() * 2);
      for (let c = 0; c < crackCount; c++) {
        if (sm.cracks.length < 22) {
          sm.cracks.push({
            part: parts[Math.floor(Math.random() * parts.length)],
            angle: Math.random() * Math.PI * 2,
            len: 0.34 + Math.random() * 0.42,
            bend: (Math.random() - 0.5) * 0.65
          });
        }
      }

      // 단계별 부서짐: 덩치 축소, 3단 머리 탈락, 모자 날아감
      sm.baseRadius = Math.max(10, sm.baseRadius * 0.94);
      sm.headRadius = Math.max(7, sm.headRadius * 0.92);
      if (sm.topRadius > 0 && hpRatio <= 0.65) {
        const lostR = sm.topRadius;
        sm.topRadius = 0;
        for (let k = 0; k < 6; k++) {
          const ang = -Math.PI * (0.1 + Math.random() * 0.8);
          const spd = 90 + Math.random() * 130;
          this._spawnSnowChunk(
            fxX,
            fxY - sm.headRadius * 0.6,
            Math.cos(ang) * spd + pushVx * 0.4,
            Math.sin(ang) * spd - 40,
            Math.max(3, lostR * 0.25)
          );
        }
      }
      if (!sm.hatDetached && sm.hatType !== "none" && hpRatio <= 0.5) {
        sm.hatDetached = true;
        const hatColor = sm.hatType === "tophat" ? "#1c222d" : sm.scarfColor;
        this._spawnSnowChunk(
          sx + sm.tilt * 10,
          fxY - sm.headRadius * 1.1,
          pushVx * 0.5 + (Math.random() - 0.5) * 140,
          -150 - Math.random() * 80,
          Math.max(5.5, sm.headRadius * 0.38),
          hatColor
        );
      }

      // 피격 지점에서 튀는 눈 덩어리와 눈가루
      const chunkCount = 7 + Math.floor(Math.random() * 4);
      for (let i = 0; i < chunkCount; i++) {
        const ang = -Math.PI * (0.08 + Math.random() * 0.84);
        const spd = 85 + Math.random() * 145;
        this._spawnSnowChunk(
          fxX + (Math.random() - 0.5) * 18,
          fxY + (Math.random() - 0.5) * 18,
          Math.cos(ang) * spd + pushVx * 0.35,
          Math.sin(ang) * spd - 20,
          2.8 + Math.random() * 3.8
        );
      }
      const puffCount = 6 + Math.floor(Math.random() * 4);
      for (let i = 0; i < puffCount; i++) {
        const ang = -Math.PI * (0.05 + Math.random() * 0.9);
        const spd = 65 + Math.random() * 120;
        this._spawnSnowPuff(
          fxX + (Math.random() - 0.5) * 20,
          fxY + (Math.random() - 0.5) * 16,
          Math.cos(ang) * spd + pushVx * 0.25,
          Math.sin(ang) * spd,
          2.0 + Math.random() * 2.4,
          0.002
        );
      }

      const pan = this._getPointerPan(sx);

      // 체력 0 도달 시 완전 붕괴 (당근/단추 파편까지 사방으로 폭발)
      if (sm.hp <= 0) {
        this.snowmen.splice(index, 1);
        for (let i = 0; i < 24; i++) {
          const ang = -Math.PI * (0.04 + Math.random() * 0.92);
          const spd = 110 + Math.random() * 195;
          this._spawnSnowChunk(
            sx + (Math.random() - 0.5) * sm.baseRadius,
            fxY + (Math.random() - 0.5) * sm.baseRadius,
            Math.cos(ang) * spd + pushVx * 0.4,
            Math.sin(ang) * spd - 45,
            3.6 + Math.random() * 5.2
          );
        }
        // 당근 코와 까만 단추 파편
        this._spawnSnowChunk(fxX, fxY - sm.headRadius * 0.4, (Math.random() - 0.5) * 180, -165, 5.2, "#ef7b2c");
        for (let b = 0; b < 3; b++) {
          this._spawnSnowChunk(sx, fxY, (Math.random() - 0.5) * 160, -110 - Math.random() * 70, 3.4, "#1a202c");
        }
        for (let p = 0; p < 20; p++) {
          const ang = -Math.PI * (0.05 + Math.random() * 0.9);
          const spd = 80 + Math.random() * 160;
          this._spawnSnowPuff(
            sx + (Math.random() - 0.5) * 28,
            fxY,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd,
            2.4 + Math.random() * 2.8,
            0.005
          );
        }
        this._emitSfx("shatter", { combo: combo, pan: pan });
        return true;
      }

      this._emitSfx("chip", { combo: combo, pan: pan });
      return true;
    }

    /**
     * 바닥 눈덩이 연타/피격 시 균열, 크기 감소, 완전 붕괴 처리
     */
    _damagePlacedBall(index, hitX, hitY, damage, impactVx) {
      const ball = this.placedBalls[index];
      if (!ball) return false;

      const dmg = typeof damage === "number" ? damage : 1;
      const pushVx = typeof impactVx === "number" ? impactVx : 0;
      const combo = this._bumpTapCombo();
      const now = performance.now();
      const bx = ball.u * this.width;
      const fxX = typeof hitX === "number" ? hitX : bx;
      const fxY = typeof hitY === "number" ? hitY : ball.y;

      ball.hp -= dmg;
      ball.hitShake = 1;
      ball.hitFlash = 1;
      ball.lastHitTime = now;
      ball.healDelay = 0.6;
      ball.healProgress = (ball.healProgress || 0) * 0.25;
      ball.radius = Math.max(6, ball.radius * 0.89);

      for (let c = 0; c < 2; c++) {
        if (ball.cracks.length < 14) {
          ball.cracks.push({
            angle: Math.random() * Math.PI * 2,
            len: 0.35 + Math.random() * 0.45,
            bend: (Math.random() - 0.5) * 0.6
          });
        }
      }

      const chunkCount = 6 + Math.floor(Math.random() * 4);
      for (let i = 0; i < chunkCount; i++) {
        const ang = -Math.PI * (0.08 + Math.random() * 0.84);
        const spd = 75 + Math.random() * 130;
        this._spawnSnowChunk(
          fxX + (Math.random() - 0.5) * ball.radius,
          fxY + (Math.random() - 0.5) * ball.radius * 0.6,
          Math.cos(ang) * spd + pushVx * 0.3,
          Math.sin(ang) * spd - 15,
          2.6 + Math.random() * 3.4
        );
      }
      for (let p = 0; p < 6; p++) {
        const ang = -Math.PI * (0.1 + Math.random() * 0.8);
        const spd = 55 + Math.random() * 95;
        this._spawnSnowPuff(
          fxX + (Math.random() - 0.5) * 14,
          fxY,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd,
          1.8 + Math.random() * 2.2,
          0.0025
        );
      }

      const pan = this._getPointerPan(bx);

      if (ball.hp <= 0 || ball.radius <= 6.5) {
        this.placedBalls.splice(index, 1);
        for (let i = 0; i < 18; i++) {
          const ang = -Math.PI * (0.05 + Math.random() * 0.9);
          const spd = 95 + Math.random() * 165;
          this._spawnSnowChunk(
            bx + (Math.random() - 0.5) * 18,
            fxY,
            Math.cos(ang) * spd + pushVx * 0.35,
            Math.sin(ang) * spd - 35,
            3.0 + Math.random() * 4.4
          );
        }
        for (let p = 0; p < 14; p++) {
          const ang = -Math.PI * (0.08 + Math.random() * 0.84);
          const spd = 65 + Math.random() * 130;
          this._spawnSnowPuff(
            bx + (Math.random() - 0.5) * 16,
            fxY,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd,
            2.0 + Math.random() * 2.5,
            0.0045
          );
        }
        this._emitSfx("shatter", { combo: combo, pan: pan });
        return true;
      }

      this._emitSfx("chip", { combo: combo, pan: pan });
      return true;
    }

    /**
     * 놓여진 눈덩이 또는 2단 눈사람 중 합체 가능한 대상 찾기
     */
    _findMergeTarget(x, y, radius) {
      // 1. 바닥에 놓인 단일 눈덩이 확인
      for (let i = this.placedBalls.length - 1; i >= 0; i--) {
        const b = this.placedBalls[i];
        const bx = b.u * this.width;
        const by = b.y;
        const horizLimit = b.radius + radius * 0.95 + 10;
        if (
          Math.abs(x - bx) <= horizLimit &&
          y <= by + b.radius * 0.5 &&
          y >= by - b.radius - radius * 2.4
        ) {
          return {
            type: "ball",
            index: i,
            x: bx,
            y: by - b.radius * 0.72 - radius * 0.62,
            r: b.radius
          };
        }
      }

      // 2. 2단 눈사람 위에 3단째 올리기 확인
      for (let i = this.snowmen.length - 1; i >= 0; i--) {
        const sm = this.snowmen[i];
        if (sm.topRadius > 0) continue;
        const sx = sm.u * this.width;
        const baseY = this._getSnowSurfaceY(sm.u) - sm.baseRadius * 0.72;
        const headY = baseY - sm.baseRadius * 0.75 - sm.headRadius * 0.72;
        const horizLimit = sm.headRadius + radius + 8;
        if (
          Math.abs(x - sx) <= horizLimit &&
          y <= headY + sm.headRadius * 0.4 &&
          y >= headY - sm.headRadius - radius * 2.4
        ) {
          return {
            type: "snowman",
            index: i,
            x: sx,
            y: headY - sm.headRadius * 0.72 - radius * 0.62,
            r: sm.headRadius
          };
        }
      }

      return null;
    }

    /**
     * 바닥 위에서 눈덩이를 묵직하게 한 스텝 굴리며 느리게 키우기
     */
    _advanceRollingStep(ball, stepDx, stepDy) {
      const stepDist = Math.hypot(stepDx, stepDy);
      if (stepDist <= 0.2) return;

      ball.rolledDist += stepDist;
      ball.angle += (stepDx / Math.max(16, ball.radius * 1.45)) * 0.65;

      const carved = this._carveSnowAt(
        ball.x,
        Math.max(20, ball.radius * 1.15),
        Math.min(0.045, stepDist * 0.0008),
        0
      );
      const growth = Math.min(stepDist, 22) * 0.036 + Math.min(carved, 0.18) * 3.2;
      ball.radius = Math.min(44, ball.radius + growth);
      if (ball.origRadius) {
        ball.origRadius = Math.max(ball.origRadius, ball.radius);
      }

      if (stepDist > 4 && Math.random() < 0.35) {
        const u = Math.max(0, Math.min(1, ball.x / Math.max(1, this.width)));
        const localTopY = this._getSnowSurfaceY(u);
        this._spawnSnowPuff(
          ball.x - Math.sign(stepDx || 1) * ball.radius * 0.5 + (Math.random() - 0.5) * 10,
          Math.min(this.height - 2, localTopY + 1),
          -stepDx * 0.45 + (Math.random() - 0.5) * 28,
          -20 - Math.random() * 32,
          1.3 + Math.random() * 1.7,
          0
        );
      }
    }

    /**
     * 좌클릭 시작: 눈사람 클릭/드래그 대기, 눈덩이 선택 대기, 바닥 굴리기, 또는 공중 새총 조준
     */
    startScoop(x, y) {
      if (!this.mouseInteractive || this.reducedMotion) return false;
      if (this.width <= 0 || this.height <= 0 || x < 0 || x > this.width) return false;

      // 1. 눈사람 위를 누르면 드래그(들고 이동) vs 클릭(타격) 판정 대기
      const hitSnowman = this._findSnowmanAt(x, y);
      if (hitSnowman) {
        const sm = hitSnowman.snowman;
        const baseY = this._getSnowSurfaceY(sm.u) - sm.baseRadius * 0.72 + (sm.dropY || 0);
        this.pendingSnowmanPick = {
          snowman: sm,
          startX: x,
          startY: y,
          offsetX: sm.u * this.width - x,
          offsetY: baseY - y
        };
        return true;
      }

      // 2. 바닥 눈덩이 위를 누르면 드래그(들기) vs 클릭(타격) 판정 대기
      const hitBall = this._findPlacedBallAt(x, y, 14);
      if (hitBall) {
        this.pendingBallPick = {
          ball: hitBall.ball,
          startX: x,
          startY: y
        };
        return true;
      }

      // 3. 바닥 눈 영역에서 새 눈덩이 씨앗 묵직하게 굴리기 시작
      const u = x / Math.max(1, this.width);
      const surfaceY = this._getSnowSurfaceY(u);
      const minStartY = Math.min(surfaceY - 56, this.height - 96);
      if (y >= minStartY) {
        this._carveSnowAt(x, 24, 0.03, 0);
        this.rollingBall = {
          x: x,
          y: y,
          targetX: x,
          targetY: y,
          radius: 7,
          origRadius: 7,
          angle: 0,
          rolledDist: 0,
          fromPlaced: false,
          snappedTarget: null,
          maxHp: 3,
          hp: 3,
          cracks: []
        };
        return true;
      }

      // 4. 공중 영역에서 드래그 시 손에 쥐고 휘둘러 던지기 시작 (짧은 클릭 시에는 UI 토글 유지)
      this.aimThrow = {
        startX: x,
        startY: y,
        curX: x,
        curY: y,
        active: false,
        radius: 13,
        angle: 0,
        trail: []
      };
      return true;
    }

    /**
     * 좌클릭 드래그: 눈사람 들고 이동, 눈덩이 선택/슬링샷 조준 전환 및 마우스 속도에 맞춘 묵직한 굴리기
     */
    moveScoop(x, y) {
      // 0. 눈사람 클릭 vs 드래그(들고 이동) 분기
      if (this.pendingSnowmanPick) {
        const pick = this.pendingSnowmanPick;
        const sm = pick.snowman;
        const now = performance.now();
        const threshold = now - (sm.lastHitTime || 0) < 420 ? 18 : 10;
        const movedDist = Math.hypot(x - pick.startX, y - pick.startY);
        if (movedDist >= threshold) {
          this.pendingSnowmanPick = null;
          const idx = this.snowmen.indexOf(sm);
          if (idx !== -1) {
            this.snowmen.splice(idx, 1);
            this.draggingSnowman = {
              snowman: sm,
              x: Math.max(24, Math.min(this.width - 24, x + pick.offsetX)),
              baseY: Math.max(48, Math.min(this.height - 10, y + pick.offsetY)),
              offsetX: pick.offsetX,
              offsetY: pick.offsetY,
              sway: 0
            };
          }
        }
        return;
      }

      // 0-1. 들고 있는 눈사람 이동
      if (this.draggingSnowman) {
        const drag = this.draggingSnowman;
        const nextX = Math.max(24, Math.min(this.width - 24, x + drag.offsetX));
        const nextBaseY = Math.max(48, Math.min(this.height - 10, y + drag.offsetY));
        drag.sway = Math.max(-0.28, Math.min(0.28, drag.sway * 0.72 + (nextX - drag.x) * 0.008));
        drag.x = nextX;
        drag.baseY = nextBaseY;
        return;
      }

      // A. 바닥 눈덩이 클릭 vs 드래그(집어 들기) 분기
      if (this.pendingBallPick) {
        const pick = this.pendingBallPick;
        const ball = pick.ball;
        const now = performance.now();
        const threshold = now - (ball.lastHitTime || 0) < 420 ? 18 : 10;
        const movedDist = Math.hypot(x - pick.startX, y - pick.startY);
        if (movedDist >= threshold) {
          this.pendingBallPick = null;
          const idx = this.placedBalls.indexOf(ball);
          if (idx !== -1) {
            this.placedBalls.splice(idx, 1);
            this.rollingBall = {
              x: x,
              y: y,
              targetX: x,
              targetY: y,
              radius: ball.radius,
              origRadius: ball.origRadius || ball.radius,
              angle: ball.angle,
              rolledDist: 20,
              fromPlaced: true,
              snappedTarget: null,
              maxHp: ball.maxHp,
              hp: ball.hp,
              cracks: ball.cracks ? ball.cracks.slice() : []
            };
          }
        }
        if (!this.rollingBall) return;
      }

      // B. 공중 손에 쥐고 휘두르기(투포환 스윙)
      if (this.aimThrow) {
        const aim = this.aimThrow;
        const dx = x - aim.curX;
        aim.curX = x;
        aim.curY = y;
        aim.angle += dx * 0.03;
        aim.trail.push({ x: x, y: y });
        if (aim.trail.length > 6) {
          aim.trail.shift();
        }
        if (!aim.active && Math.hypot(x - aim.startX, y - aim.startY) >= 10) {
          aim.active = true;
        }
        return;
      }

      // C. 눈덩이 굴리기 및 들어 올리기
      const ball = this.rollingBall;
      if (!ball) return;

      ball.targetX = x;
      ball.targetY = y;

      const u = Math.max(0, Math.min(1, x / Math.max(1, this.width)));
      const localTopY = this._getSnowSurfaceY(u);
      const mergeCandidate = ball.radius >= 9 ? this._findMergeTarget(x, y, ball.radius) : null;

      if (!mergeCandidate && y >= localTopY - ball.radius - 18) {
        // 큰 눈덩이일수록 질량감 있게 마우스를 따라오며 과속 성장 방지
        const follow = Math.max(0.28, 0.54 - (ball.radius / 44) * 0.22);
        const stepDx = (x - ball.x) * follow;
        const desiredY = Math.min(y, localTopY - ball.radius * 0.72);
        const stepDy = (desiredY - ball.y) * Math.min(0.65, follow + 0.15);

        ball.x += stepDx;
        ball.y += stepDy;
        this._advanceRollingStep(ball, stepDx, stepDy);
      } else {
        const dx = x - ball.x;
        const dy = y - ball.y;
        const dist = Math.hypot(dx, dy);
        ball.x = x;
        ball.y = y;
        if (dist > 0.5) {
          ball.rolledDist += dist;
          ball.angle += dx * 0.012;
        }
      }

      ball.snappedTarget = mergeCandidate || (ball.radius >= 9 ? this._findMergeTarget(ball.x, ball.y, ball.radius) : null);
    }

    /**
     * 좌클릭 해제: 눈사람 타격/내려놓기, 눈덩이 타격, 새총 투척, 눈사람 합체, 스냅 던지기, 바닥 안착
     */
    releaseScoop() {
      // 0. 눈사람을 드래그 없이 클릭만 했으면 연타 타격 처리
      if (this.pendingSnowmanPick) {
        const pick = this.pendingSnowmanPick;
        this.pendingSnowmanPick = null;
        const idx = this.snowmen.indexOf(pick.snowman);
        if (idx !== -1) {
          this._damageSnowman(idx, pick.startX, pick.startY, 1, 0);
        }
        this.lastActionConsumedClick = true;
        return;
      }

      // 0-1. 들고 이동하던 눈사람을 새 위치에 내려놓기 (공중에 놓으면 중력으로 낙하 착지)
      if (this.draggingSnowman) {
        const drag = this.draggingSnowman;
        this.draggingSnowman = null;
        const u = Math.max(0.04, Math.min(0.96, drag.x / Math.max(1, this.width)));
        const surfaceY = this._getSnowSurfaceY(u);
        const restBaseY = surfaceY - drag.snowman.baseRadius * 0.72;
        drag.snowman.u = u;
        drag.snowman.dropY = Math.min(0, drag.baseY - restBaseY);
        drag.snowman.dropVy = 0;
        this._pushSnowman(drag.snowman);
        if (drag.snowman.dropY > -8) {
          this._spawnCelebrateBurst(drag.x, Math.min(this.height - 2, surfaceY), 6);
        }
        this.lastActionConsumedClick = true;
        return;
      }

      // 1. 바닥 눈덩이를 드래그 없이 클릭만 했으면 연타 타격 처리
      if (this.pendingBallPick) {
        const pick = this.pendingBallPick;
        this.pendingBallPick = null;
        const idx = this.placedBalls.indexOf(pick.ball);
        if (idx !== -1) {
          this._damagePlacedBall(idx, pick.startX, pick.startY, 1, 0);
        }
        this.lastActionConsumedClick = true;
        return;
      }

      // 2. 공중 손에 쥔 눈덩이 놓는 순간의 가속도·방향으로 투척 (제자리 클릭이면 UI 토글 유지)
      if (this.aimThrow) {
        const aim = this.aimThrow;
        this.aimThrow = null;
        if (aim.active) {
          const vel = this._getThrowVelocity();
          const launchVx = vel.vx * 1.12;
          const launchVy = vel.vy * 1.12;
          this.thrownBalls.push({
            mode: "arc",
            age: 0,
            x: aim.curX,
            y: aim.curY,
            vx: launchVx,
            vy: launchVy,
            radius: aim.radius,
            angle: aim.angle || 0
          });
          if (Math.hypot(vel.vx, vel.vy) > 90) {
            this._emitSfx("throw", { pan: this._getPointerPan(aim.curX) });
          }
          this.lastActionConsumedClick = true;
        }
        return;
      }

      const ball = this.rollingBall;
      if (!ball) return;
      this.rollingBall = null;

      // 3. 바닥을 굴리지 않고 짧게 연타/클릭만 한 경우 눈 파내기 & 파편 튀기
      if (!ball.fromPlaced && ball.rolledDist < 10) {
        this.pokeSnow(ball.x, ball.y);
        this.lastActionConsumedClick = true;
        return;
      }

      this.lastActionConsumedClick = true;
      const target = ball.radius >= 9 ? this._findMergeTarget(ball.x, ball.y, ball.radius) : null;

      // 4. 다른 눈덩이 또는 2단 눈사람 위에 올려 눈사람 만들기
      if (target) {
        if (target.type === "ball") {
          const baseBall = this.placedBalls.splice(target.index, 1)[0];
          const rA = baseBall.radius;
          const rB = ball.radius;
          const baseRadius = Math.max(14, Math.max(rA, rB * 1.05));
          const headRadius = Math.max(10, Math.min(rB, baseRadius * 0.8));

          this._pushSnowman(
            this._initSnowmanStats({
              u: baseBall.u,
              baseRadius: baseRadius,
              headRadius: headRadius,
              topRadius: 0,
              scarfColor: SCARF_COLORS[Math.floor(Math.random() * SCARF_COLORS.length)],
              hatType: HAT_TYPES[Math.floor(Math.random() * HAT_TYPES.length)],
              tilt: (Math.random() - 0.5) * 0.08
            })
          );
          this._spawnCelebrateBurst(baseBall.u * this.width, target.y, 18);
          return;
        }

        if (target.type === "snowman") {
          const sm = this.snowmen[target.index];
          sm.topRadius = Math.max(8, Math.min(ball.radius, sm.headRadius * 0.76));
          sm.origTopRadius = sm.topRadius;
          sm.maxHp = (sm.maxHp || 5) + 2;
          sm.hp = Math.min(sm.maxHp, (sm.hp || 3) + 2);
          this._spawnCelebrateBurst(sm.u * this.width, target.y, 14);
          return;
        }
      }

      // 5. 마우스를 놓는 순간의 가속도·방향으로 투포환처럼 날리기 (크기에 따른 무게감 적용)
      const flick = this._getThrowVelocity();
      const flickSpeed = Math.hypot(flick.vx, flick.vy);
      const u = Math.max(0.02, Math.min(0.98, ball.x / Math.max(1, this.width)));
      const surfaceY = this._getSnowSurfaceY(u);
      const isLifted = ball.y < surfaceY - ball.radius * 1.15;
      const massScale = 1.22 - (ball.radius / 44) * 0.28;

      if (ball.radius >= 9 && ((isLifted && flickSpeed > 130) || (flickSpeed > 220 && flick.vy < -75))) {
        this.thrownBalls.push({
          mode: "arc",
          age: 0,
          x: ball.x,
          y: ball.y,
          vx: flick.vx * massScale,
          vy: flick.vy * massScale,
          radius: ball.radius,
          angle: ball.angle
        });
        this._emitSfx("throw", { pan: this._getPointerPan(ball.x) });
        return;
      }

      // 6. 일정 크기 이상 굴린 눈덩이는 바닥에 내려놓기 (기존 내구도/균열 유지)
      if (ball.radius >= 9 || ball.fromPlaced) {
        if (this.placedBalls.length >= 10) {
          this.placedBalls.shift();
        }
        this.placedBalls.push(
          this._createPlacedBall(
            u,
            Math.min(ball.y, surfaceY - ball.radius * 0.72),
            ball.radius,
            ball.angle,
            {
              origRadius: ball.origRadius,
              maxHp: ball.maxHp,
              hp: ball.hp,
              cracks: ball.cracks
            }
          )
        );
        return;
      }

      // 7. 소형 눈덩이 해제 시 가벼운 눈가루
      this._spawnCelebrateBurst(ball.x, Math.min(this.height - 2, surfaceY), 10);
    }

    /**
     * 우클릭 눈싸움 투척: 화면 아래쪽 시점에서 커서 위치 (targetX, targetY)로 원근 투척
     */
    throwSnowballAt(targetX, targetY) {
      if (!this.mouseInteractive || this.reducedMotion) return false;
      if (this.width <= 0 || this.height <= 0) return false;

      const startX = this.width * 0.5 + (targetX - this.width * 0.5) * 0.22;
      const startY = this.height + 18;
      const dist = Math.hypot(targetX - startX, targetY - startY);
      const flightDur = Math.max(0.24, Math.min(0.56, dist / 1450));
      const arcHeight = Math.max(55, Math.min(180, dist * 0.24));

      this.thrownBalls.push({
        mode: "pov",
        startX: startX,
        startY: startY,
        targetX: targetX,
        targetY: targetY,
        x: startX,
        y: startY,
        elapsed: 0,
        flightDur: flightDur,
        arcHeight: arcHeight,
        startRadius: 25,
        endRadius: 11,
        radius: 25,
        angle: 0
      });

      this._emitSfx("throw", { pan: this._getPointerPan(targetX) });
      return true;
    }

    _pushSnowman(snowman) {
      if (this.snowmen.length >= 6) {
        this.snowmen.shift();
      }
      this.snowmen.push(snowman);
    }

    _spawnCelebrateBurst(x, y, count) {
      for (let i = 0; i < count; i++) {
        const angle = -Math.PI * (0.1 + Math.random() * 0.8);
        const spd = 65 + Math.random() * 115;
        this._spawnSnowPuff(
          x + (Math.random() - 0.5) * 20,
          y,
          Math.cos(angle) * spd,
          Math.sin(angle) * spd,
          1.8 + Math.random() * 2.2,
          0.003
        );
      }
    }

    /**
     * 원클릭 눈사람 만들기 버튼용 헬퍼
     */
    buildSnowman() {
      if (this.width <= 0 || this.height <= 0) return null;

      // 기존 눈사람들과 너무 겹치지 않는 X 비율 탐색
      let bestU = 0.2 + Math.random() * 0.6;
      for (let attempt = 0; attempt < 8; attempt++) {
        const candidate = 0.14 + Math.random() * 0.72;
        const tooClose = this.snowmen.some((sm) => Math.abs(sm.u - candidate) < 0.11);
        if (!tooClose) {
          bestU = candidate;
          break;
        }
      }

      const baseRadius = 24 + Math.random() * 8;
      const headRadius = baseRadius * (0.64 + Math.random() * 0.1);
      const snowman = this._initSnowmanStats({
        u: bestU,
        baseRadius: baseRadius,
        headRadius: headRadius,
        topRadius: 0,
        scarfColor: SCARF_COLORS[Math.floor(Math.random() * SCARF_COLORS.length)],
        hatType: HAT_TYPES[Math.floor(Math.random() * HAT_TYPES.length)],
        tilt: (Math.random() - 0.5) * 0.08
      });

      this._pushSnowman(snowman);
      const sx = bestU * this.width;
      const sy = this._getSnowSurfaceY(bestU) - baseRadius * 1.4;
      this._spawnCelebrateBurst(sx, sy, 20);
      return snowman;
    }

    _interactWithGroundSnow(dt, windPxPerSec) {
      if (!this.mouseInteractive || !this.accumulationEnabled || this.reducedMotion || !this.pointer.active) {
        return;
      }
      if (this.rollingBall || this.draggingSnowman || this.pendingSnowmanPick || this.pendingBallPick) return;

      const speed = Math.hypot(this.pointer.vx, this.pointer.vy);
      if (speed <= 8) return;

      const maxPx = this._getGroundMaxPx();
      const pointerX = this.pointer.x;
      const pointerY = this.pointer.y;
      if (pointerX < 0 || pointerX > this.width) return;

      const u = pointerX / Math.max(1, this.width);
      const localTopY = this.height - this._sampleSurface(this.groundSurface, u) * maxPx;
      if (pointerY < localTopY - 48) return;

      const moveDir = this.pointer.vx >= 0 ? 1 : -1;
      const carvePower = Math.min(0.45, (speed / 240) * dt * 3.8);
      const totalCarved = this._carveSnowAt(pointerX, 44, carvePower, moveDir);

      if (totalCarved > 0.002) {
        const liftingUp = this.pointer.vy < -35;
        const puffCount = Math.min(12, Math.max(3, Math.round(speed / 38)));
        const carryPerPuff = liftingUp ? Math.min(0.009, (totalCarved * 0.25) / puffCount) : 0.0025;
        for (let p = 0; p < puffCount; p++) {
          const spawnX = pointerX + (Math.random() - 0.5) * 26;
          const spawnY = Math.min(this.height - 2, localTopY + Math.random() * 6);
          const vx =
            this.pointer.vx * (0.34 + Math.random() * 0.35) +
            windPxPerSec * 0.2 +
            (Math.random() - 0.5) * 55;
          const vy =
            (liftingUp ? -115 : -55) -
            Math.min(160, speed * 0.38) -
            Math.random() * 65;
          this._spawnSnowPuff(spawnX, spawnY, vx, vy, undefined, carryPerPuff);
        }
      }
    }

    pokeSnow(x, y) {
      if (!this.mouseInteractive || !this.accumulationEnabled || this.reducedMotion) return false;
      if (this.width <= 0 || this.height <= 0 || x < 0 || x > this.width) return false;

      const maxPx = this._getGroundMaxPx();
      const u = x / Math.max(1, this.width);
      const localSnowPx = this._sampleSurface(this.groundSurface, u) * maxPx;
      const surfaceY = this.height - localSnowPx;

      if (y < surfaceY - 56 || localSnowPx < 0.8) return false;

      const combo = this._bumpTapCombo();
      const power = Math.min(0.28, 0.14 + combo * 0.025);
      const carvedSum = this._carveSnowAt(x, 38, power, 0);
      if (carvedSum > 0.002) {
        const carryPerPuff = Math.min(0.008, (carvedSum * 0.25) / 14);
        for (let p = 0; p < 14; p++) {
          const angle = -Math.PI * (0.15 + Math.random() * 0.7);
          const spd = 75 + Math.random() * 120;
          this._spawnSnowPuff(
            x + (Math.random() - 0.5) * 22,
            Math.min(this.height - 2, surfaceY + 2),
            Math.cos(angle) * spd,
            Math.sin(angle) * spd,
            undefined,
            carryPerPuff
          );
        }
        for (let c = 0; c < 6; c++) {
          const angle = -Math.PI * (0.12 + Math.random() * 0.76);
          const spd = 85 + Math.random() * 135;
          this._spawnSnowChunk(
            x + (Math.random() - 0.5) * 20,
            Math.min(this.height - 2, surfaceY),
            Math.cos(angle) * spd,
            Math.sin(angle) * spd - 15,
            2.4 + Math.random() * 3.0
          );
        }
        this._emitSfx("chip", { combo: combo, pan: this._getPointerPan(x) });
      }

      return true;
    }

    _updateKickParticles(dt, windPxPerSec) {
      const gravity = 250;
      const maxPx = this._getGroundMaxPx();

      for (let i = this.kickParticles.length - 1; i >= 0; i--) {
        const kp = this.kickParticles[i];
        kp.life -= dt;
        if (kp.life <= 0 || kp.y > this.height + 12) {
          this.kickParticles.splice(i, 1);
          continue;
        }

        kp.vx += (windPxPerSec * 0.7 - kp.vx) * Math.min(1, dt * 1.6);
        kp.vy += gravity * dt;
        kp.x += kp.vx * dt;
        kp.y += kp.vy * dt;

        if (kp.carryAmount > 0 && kp.vy > 0 && kp.x >= 0 && kp.x < this.width) {
          const u = kp.x / Math.max(1, this.width);
          const curPx = this.accumulationEnabled ? this._sampleSurface(this.groundSurface, u) * maxPx : 0;
          const hitY = Math.max(4, this.height - curPx * 0.75);
          if (kp.y >= hitY) {
            if (this.accumulationEnabled) {
              this._depositToSurface(this.groundSurface, u, kp.carryAmount);
            }
            this.kickParticles.splice(i, 1);
          }
        }
      }
    }

    /**
     * 눈덩이 굴리기 추적, 피격 흔들림 감쇠, 포물선/원근 투척 충돌, 파편·자국 업데이트
     */
    _updateSnowObjects(dt, windPxPerSec) {
      const gravity = 460;

      // 1. 바닥에서 굴리는 중인 눈덩이가 목표 커서를 묵직한 속도로 따라가도록 보간
      if (this.rollingBall) {
        const rb = this.rollingBall;
        const uRoll = Math.max(0, Math.min(1, rb.x / Math.max(1, this.width)));
        const localTopY = this._getSnowSurfaceY(uRoll);
        if (rb.y >= localTopY - rb.radius - 36 && Math.abs(rb.targetX - rb.x) > 0.5) {
          const glideRate = Math.min(1, dt * (7.5 - (rb.radius / 44) * 3.0));
          const stepDx = (rb.targetX - rb.x) * glideRate;
          const desiredY = Math.min(rb.targetY, localTopY - rb.radius * 0.72);
          const stepDy = (desiredY - rb.y) * Math.min(1, dt * 8.5);
          rb.x += stepDx;
          rb.y += stepDy;
          this._advanceRollingStep(rb, stepDx, stepDy);
          rb.snappedTarget = rb.radius >= 9 ? this._findMergeTarget(rb.x, rb.y, rb.radius) : null;
        }
      }

      // 2. 바닥에 놓인 눈덩이 안착 및 피격 흔들림 감쇠
      for (let i = 0; i < this.placedBalls.length; i++) {
        const b = this.placedBalls[i];
        const targetY = this._getSnowSurfaceY(b.u) - b.radius * 0.72;
        if (b.y < targetY - 1) {
          b.vy += gravity * dt;
          b.y += b.vy * dt;
          if (b.y >= targetY) {
            b.y = targetY;
            b.vy = 0;
            b.settled = true;
          }
        } else {
          b.y += (targetY - b.y) * Math.min(1, dt * 6);
          b.vy = 0;
          b.settled = true;
        }
        if (b.hitShake > 0) b.hitShake = Math.max(0, b.hitShake - dt * 6.5);
        if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt * 5.0);
        if (b.healGlow > 0) b.healGlow = Math.max(0, b.healGlow - dt * 2.2);
        if (b.healDelay > 0) b.healDelay = Math.max(0, b.healDelay - dt);
      }

      // 3. 눈사람 피격 흔들림·회복 광택 감쇠 및 들어 올린 눈사람 낙하 착지
      for (let i = 0; i < this.snowmen.length; i++) {
        const sm = this.snowmen[i];
        if (sm.hitShake > 0) sm.hitShake = Math.max(0, sm.hitShake - dt * 6.5);
        if (sm.hitFlash > 0) sm.hitFlash = Math.max(0, sm.hitFlash - dt * 5.0);
        if (sm.healGlow > 0) sm.healGlow = Math.max(0, sm.healGlow - dt * 2.2);
        if (sm.healDelay > 0) sm.healDelay = Math.max(0, sm.healDelay - dt);

        if ((sm.dropY || 0) < 0) {
          sm.dropVy = (sm.dropVy || 0) + gravity * dt;
          sm.dropY += sm.dropVy * dt;
          if (sm.dropY >= 0) {
            sm.dropY = 0;
            sm.dropVy = 0;
            const landX = sm.u * this.width;
            const landY = Math.min(this.height - 2, this._getSnowSurfaceY(sm.u));
            this._spawnCelebrateBurst(landX, landY, 8);
          }
        }
      }

      // 4. 던진 눈덩이 (우클릭 POV 원근 투척 & 좌클릭 포물선 투척)
      for (let i = this.thrownBalls.length - 1; i >= 0; i--) {
        const tb = this.thrownBalls[i];

        if (tb.mode === "pov") {
          tb.elapsed += dt;
          const p = Math.min(1, tb.elapsed / Math.max(0.05, tb.flightDur));
          tb.x = tb.startX + (tb.targetX - tb.startX) * p;
          tb.y = tb.startY + (tb.targetY - tb.startY) * p - Math.sin(p * Math.PI) * tb.arcHeight;
          tb.radius = tb.startRadius + (tb.endRadius - tb.startRadius) * p;
          tb.angle += dt * 11;

          if (p >= 1) {
            const impactVx = (tb.targetX - tb.startX) * 0.3;
            const hitSm = this._findSnowmanAt(tb.x, tb.y);
            if (hitSm) {
              this._damageSnowman(hitSm.index, tb.x, tb.y, 2, impactVx);
            } else {
              const hitBall = this._findPlacedBallAt(tb.x, tb.y, 18);
              if (hitBall) {
                this._damagePlacedBall(hitBall.index, tb.x, tb.y, 2, impactVx);
              } else {
                const u = Math.max(0, Math.min(1, tb.x / Math.max(1, this.width)));
                const surfaceY = this._getSnowSurfaceY(u);
                if (tb.y >= surfaceY - 22) {
                  this._spawnThrownGroundBurst(tb.x, surfaceY, tb.radius, impactVx);
                } else {
                  this._spawnSnowSplat(tb.x, tb.y, 15 + Math.random() * 5);
                  this._spawnAirSplatBurst(tb.x, tb.y, tb.radius);
                }
                this._emitSfx("splat", { pan: this._getPointerPan(tb.x) });
              }
            }
            this.thrownBalls.splice(i, 1);
          }
          continue;
        }

        // 2D 포물선(arc) 눈덩이 물리 & 눈사람/눈덩이/바닥 충돌 검사
        tb.age = (tb.age || 0) + dt;
        tb.vx += (windPxPerSec * 0.35 - tb.vx) * Math.min(1, dt * 0.6);
        tb.vy += gravity * dt;
        tb.x += tb.vx * dt;
        tb.y += tb.vy * dt;
        tb.angle += tb.vx * dt * 0.04;

        if (tb.x < -80 || tb.x > this.width + 80 || tb.y > this.height + 60) {
          this.thrownBalls.splice(i, 1);
          continue;
        }

        const hitSm = this._findSnowmanAt(tb.x, tb.y);
        if (hitSm) {
          const dmg = Math.max(1, Math.round(tb.radius / 14));
          this._damageSnowman(hitSm.index, tb.x, tb.y, dmg, tb.vx * 0.35);
          this.thrownBalls.splice(i, 1);
          continue;
        }

        if (tb.age > 0.08) {
          const hitBall = this._findPlacedBallAt(tb.x, tb.y, Math.max(8, tb.radius * 0.6));
          if (hitBall) {
            this._damagePlacedBall(hitBall.index, tb.x, tb.y, 1, tb.vx * 0.35);
            this.thrownBalls.splice(i, 1);
            continue;
          }
        }

        const u = Math.max(0, Math.min(1, tb.x / Math.max(1, this.width)));
        const surfaceY = this._getSnowSurfaceY(u);
        if (tb.y + tb.radius * 0.5 >= surfaceY && tb.vy > 0) {
          this._spawnThrownGroundBurst(tb.x, surfaceY, tb.radius, tb.vx * 0.25);
          this._emitSfx("splat", { pan: this._getPointerPan(tb.x) });
          this.thrownBalls.splice(i, 1);
        }
      }

      // 5. 떨어지는 눈 덩어리/파편 업데이트
      const chunkGravity = 520;
      for (let i = this.snowChunks.length - 1; i >= 0; i--) {
        const ch = this.snowChunks[i];
        ch.life -= dt;
        if (ch.life <= 0 || ch.y > this.height + 16) {
          this.snowChunks.splice(i, 1);
          continue;
        }
        ch.vx += (windPxPerSec * 0.25 - ch.vx) * Math.min(1, dt * 1.1);
        ch.vy += chunkGravity * dt;
        ch.x += ch.vx * dt;
        ch.y += ch.vy * dt;
        ch.rot += ch.vrot * dt;

        const cu = Math.max(0, Math.min(1, ch.x / Math.max(1, this.width)));
        const surfaceY = this._getSnowSurfaceY(cu);
        if (ch.y >= surfaceY && ch.vy > 0) {
          if (this.accumulationEnabled && ch.color === "#eef5ff") {
            this._depositToSurface(this.groundSurface, cu, 0.0025);
          }
          this.snowChunks.splice(i, 1);
        }
      }

      // 6. 화면에 묻은 눈덩이 자국 서서히 흘러내리며 소멸
      for (let i = this.snowSplats.length - 1; i >= 0; i--) {
        const sp = this.snowSplats[i];
        sp.life -= dt;
        sp.y += dt * 4;
        if (sp.life <= 0) {
          this.snowSplats.splice(i, 1);
        }
      }
    }

    _spawnThrownGroundBurst(x, surfaceY, radius, pushVx) {
      const u = Math.max(0, Math.min(1, x / Math.max(1, this.width)));
      const burstCount = Math.min(34, Math.max(12, Math.round(radius * 1.05)));
      const carry = Math.min(0.014, (radius * 0.008) / burstCount);
      for (let p = 0; p < burstCount; p++) {
        const ang = -Math.PI * (0.08 + Math.random() * 0.84);
        const spd = 70 + Math.random() * 140;
        this._spawnSnowPuff(
          x + (Math.random() - 0.5) * radius,
          surfaceY - 2,
          Math.cos(ang) * spd + pushVx,
          Math.sin(ang) * spd,
          1.8 + Math.random() * 2.4,
          carry
        );
      }
      const chunkCount = Math.min(14, Math.max(5, Math.round(radius * 0.45)));
      for (let c = 0; c < chunkCount; c++) {
        const ang = -Math.PI * (0.1 + Math.random() * 0.8);
        const spd = 85 + Math.random() * 150;
        this._spawnSnowChunk(
          x + (Math.random() - 0.5) * radius,
          surfaceY - 2,
          Math.cos(ang) * spd + pushVx,
          Math.sin(ang) * spd - 20,
          2.6 + Math.random() * 3.4
        );
      }
      if (this.accumulationEnabled) {
        this._depositToSurface(this.groundSurface, u, Math.min(0.04, radius * 0.0014));
      }
    }

    _spawnAirSplatBurst(x, y, radius) {
      for (let p = 0; p < 12; p++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 45 + Math.random() * 95;
        this._spawnSnowPuff(
          x + (Math.random() - 0.5) * 10,
          y + (Math.random() - 0.5) * 10,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd - 20,
          1.8 + Math.random() * 2.2,
          0
        );
      }
      for (let c = 0; c < 8; c++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 65 + Math.random() * 125;
        this._spawnSnowChunk(
          x + (Math.random() - 0.5) * radius,
          y + (Math.random() - 0.5) * radius,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd - 30,
          2.5 + Math.random() * 3.2
        );
      }
    }

    update(dt, time) {
      if (this.width <= 0 || this.height <= 0) return;

      const motionScale = this.reducedMotion ? 0.45 : 1;
      const effectiveDt = dt * motionScale;

      const baseWindRatio = this.windStrength / 100;
      const windPower = baseWindRatio * 0.45 + Math.pow(baseWindRatio, 1.75) * 1.55;
      const gustWave =
        0.68 +
        0.24 * Math.sin(time * 0.23) +
        0.14 * Math.sin(time * 0.57 + 1.1) +
        0.08 * Math.cos(time * 1.07);
      const directionalWave = 0.8 + 0.2 * Math.sin(time * 0.11);
      const windPxPerSec = this.windDirection * windPower * 340 * gustWave * directionalWave;

      this.currentWindFactor = Math.max(
        0.05,
        Math.min(1, Math.pow(baseWindRatio, 0.92) * (0.65 + 0.35 * gustWave))
      );

      if (performance.now() - this.pointer.lastMoveTime > 120) {
        this.pointer.vx *= 0.88;
        this.pointer.vy *= 0.88;
      }

      const pointerEffectActive =
        this.mouseInteractive &&
        !this.reducedMotion &&
        this.pointer.active &&
        (Math.abs(this.pointer.vx) > 2 || Math.abs(this.pointer.vy) > 2);
      const interactRadius = 135;
      const interactRadiusSq = interactRadius * interactRadius;

      const blizzardRatio = baseWindRatio > 0.45 ? (baseWindRatio - 0.45) / 0.55 : 0;
      const groundMaxPx = this._getGroundMaxPx();

      // 부서진 눈사람/눈덩이 중 눈을 맞으면 복구할 대상 목록 미리 계산
      const healSnowmen = [];
      for (let i = 0; i < this.snowmen.length; i++) {
        const sm = this.snowmen[i];
        if ((sm.healDelay || 0) <= 0 && this._isSnowmanDamaged(sm)) {
          const sx = sm.u * this.width;
          const baseR = sm.baseRadius;
          const headR = sm.headRadius;
          const topR = sm.topRadius || 0;
          const baseY = this._getSnowSurfaceY(sm.u) - baseR * 0.72 + (sm.dropY || 0);
          const midY = baseY - baseR * 0.75 - headR * 0.72;
          const topY = topR > 0 ? midY - headR * 0.75 - topR * 0.72 : midY;
          healSnowmen.push({
            sm: sm,
            sx: sx,
            baseY: baseY,
            midY: midY,
            topY: topY,
            baseR: baseR,
            headR: headR,
            topR: topR
          });
        }
      }
      const healBalls = [];
      for (let i = 0; i < this.placedBalls.length; i++) {
        const b = this.placedBalls[i];
        if ((b.healDelay || 0) <= 0 && this._isBallDamaged(b)) {
          healBalls.push({ ball: b, bx: b.u * this.width, by: b.y, r: b.radius });
        }
      }
      const hasHealTargets = healSnowmen.length > 0 || healBalls.length > 0;

      for (let i = 0; i < this.flakes.length; i++) {
        const f = this.flakes[i];

        const flutter = Math.sin(time * f.driftSpeed + f.driftPhase) * (f.driftAmp + blizzardRatio * 28);
        const windEffect = windPxPerSec * (0.45 + f.depth * 0.78);
        const turbulenceY =
          blizzardRatio > 0
            ? Math.sin(time * (2.2 + f.depth * 2.5) + f.driftPhase * 2.0) *
              blizzardRatio *
              (35 + f.depth * 55)
            : 0;

        if (pointerEffectActive) {
          const dx = f.x - this.pointer.x;
          const dy = f.y - this.pointer.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < interactRadiusSq && distSq > 1) {
            const dist = Math.sqrt(distSq);
            const falloff = (1 - dist / interactRadius) * (0.4 + f.depth * 0.6);
            f.vxOffset += ((dx / dist) * 65 + this.pointer.vx * 0.28) * falloff * effectiveDt * 8;
            f.vyOffset += ((dy / dist) * 35 + this.pointer.vy * 0.16) * falloff * effectiveDt * 8;
          }
        }

        f.vxOffset *= 0.94;
        f.vyOffset *= 0.94;

        const totalVx = windEffect + flutter + f.vxOffset;
        f.lastVx = totalVx;

        f.x += totalVx * effectiveDt;
        f.y += (f.speedY + turbulenceY + f.vyOffset) * effectiveDt;

        const margin = 90;
        if (f.x > this.width + margin) {
          f.x = -margin + Math.random() * 20;
        } else if (f.x < -margin) {
          f.x = this.width + margin - Math.random() * 20;
        }

        const inViewport = f.x >= 0 && f.x < this.width;

        if (hasHealTargets && inViewport && f.y > 0) {
          let absorbedByObject = false;
          for (let hIdx = 0; hIdx < healSnowmen.length; hIdx++) {
            const target = healSnowmen[hIdx];
            const sm = target.sm;
            if (!this._isSnowmanDamaged(sm)) continue;
            if (
              Math.hypot(f.x - target.sx, f.y - target.baseY) <= target.baseR + 10 ||
              Math.hypot(f.x - target.sx, f.y - target.midY) <= target.headR + 10 ||
              (target.topR > 0 && Math.hypot(f.x - target.sx, f.y - target.topY) <= target.topR + 10)
            ) {
              this._healSnowmanByFlake(sm, f);
              absorbedByObject = true;
              break;
            }
          }
          if (!absorbedByObject) {
            for (let bIdx = 0; bIdx < healBalls.length; bIdx++) {
              const target = healBalls[bIdx];
              if (!this._isBallDamaged(target.ball)) continue;
              if (Math.hypot(f.x - target.bx, f.y - target.by) <= target.r + 9) {
                this._healPlacedBallByFlake(target.ball, f);
                absorbedByObject = true;
                break;
              }
            }
          }
          if (absorbedByObject) {
            this._respawnAtTop(f);
            continue;
          }
        }

        const u = inViewport ? f.x / Math.max(1, this.width) : 0;
        const curPx =
          this.accumulationEnabled && inViewport
            ? this._sampleSurface(this.groundSurface, u) * groundMaxPx
            : 0;
        const hitY = Math.max(4, this.height - curPx * 0.75);

        if (f.y >= hitY) {
          if (this.accumulationEnabled && inViewport) {
            const gain =
              (0.0018 + f.depth * 0.003) *
              (0.65 + Math.random() * 0.7) *
              this.accumulationSpeed;
            this._depositToSurface(this.groundSurface, u, gain);
          }
          this._respawnAtTop(f);
        }
      }

      this._interactWithGroundSnow(effectiveDt, windPxPerSec);

      if (this.accumulationEnabled && baseWindRatio >= 0.62 && !this.reducedMotion) {
        const spawnChance = Math.min(0.85, (baseWindRatio - 0.55) * 1.8);
        if (Math.random() < spawnChance) {
          const rx = Math.random() * this.width;
          const ru = rx / Math.max(1, this.width);
          const snowNorm = this._sampleSurface(this.groundSurface, ru);
          if (snowNorm > 0.06) {
            const ry = Math.max(8, this.height - snowNorm * groundMaxPx);
            this._spawnSnowPuff(
              rx,
              ry + 1,
              windPxPerSec * (0.55 + Math.random() * 0.45),
              -22 - Math.random() * 48,
              1.4 + Math.random() * 2.0,
              0
            );
          }
        }
      }

      this._updateKickParticles(effectiveDt, windPxPerSec);
      this._updateSnowObjects(effectiveDt, windPxPerSec);

      if (this.accumulationEnabled) {
        this._smoothSurface(this.groundSurface);
      }
    }

    _respawnAtTop(flake) {
      flake.x = Math.random() * (this.width + 180) - 90;
      flake.y = -flake.radius * 2 - Math.random() * 25;
      flake.vxOffset = 0;
      flake.vyOffset = 0;
      flake.lastVx = 0;
    }

    drawFlakes(ctx, lightZone, layer) {
      if (this.width <= 0 || this.height <= 0) return;

      const splitDepth = 0.52;

      for (let i = 0; i < this.flakes.length; i++) {
        const f = this.flakes[i];
        if (layer === "back" && f.depth >= splitDepth) continue;
        if (layer === "front" && f.depth < splitDepth) continue;

        const drawSize = f.radius * 2.6;
        const halfSize = drawSize * 0.5;
        const sprite = this.whiteSprites[f.spriteIndex];

        ctx.globalAlpha = f.opacity;
        ctx.drawImage(sprite, f.x - halfSize, f.y - halfSize, drawSize, drawSize);

        if (lightZone && f.y > lightZone.y - lightZone.radius * 0.7 && f.y < lightZone.coneBottomY) {
          const dx = f.x - lightZone.x;
          const dy = f.y - lightZone.y;
          const dist = Math.sqrt(dx * dx + dy * dy);

          let warmRatio = 0;
          if (dist < lightZone.radius) {
            warmRatio = 1 - dist / lightZone.radius;
          } else if (f.y > lightZone.y) {
            const verticalProgress = Math.max(
              0,
              (f.y - lightZone.y) / Math.max(1, lightZone.coneBottomY - lightZone.y)
            );
            const coneHalfW = 24 + verticalProgress * Math.min(this.width * 0.34, this.height * 0.35);
            if (Math.abs(dx) < coneHalfW) {
              warmRatio = (1 - Math.abs(dx) / coneHalfW) * (1 - verticalProgress * 0.55) * 0.75;
            }
          }

          if (warmRatio > 0.04) {
            const warmSprite = f.depth > 0.7 ? this.warmSprites[1] : this.warmSprites[0];
            ctx.globalAlpha = Math.min(1, f.opacity * warmRatio * 1.15);
            ctx.drawImage(warmSprite, f.x - halfSize, f.y - halfSize, drawSize, drawSize);
          }
        }
      }

      if (layer !== "back") {
        for (let i = 0; i < this.kickParticles.length; i++) {
          const kp = this.kickParticles[i];
          const alpha = Math.max(0, Math.min(0.95, (kp.life / kp.maxLife) * 0.88));
          const sz = kp.radius * 2.5;
          const half = sz * 0.5;
          ctx.globalAlpha = alpha;
          ctx.drawImage(this.whiteSprites[kp.spriteIndex], kp.x - half, kp.y - half, sz, sz);
        }
      }

      ctx.globalAlpha = 1;
    }

    /**
     * 입체 음영과 회전 결이 살아있는 눈덩이 한 개 그리기 (균열·피격 플래시·회복 광택 포함)
     */
    _drawSnowball(ctx, x, y, r, angle, lightZone, cracks, hitFlash, healGlow) {
      if (r <= 1) return;

      // 은은한 하단 접지 그림자
      ctx.fillStyle = "rgba(6, 12, 24, 0.28)";
      ctx.beginPath();
      ctx.arc(x + r * 0.06, y + r * 0.78, r * 0.65, 0, Math.PI * 2);
      ctx.fill();

      // 입체 구형 설면 그라데이션 (좌상단 밝음 → 우하단 푸른 그늘)
      const grad = ctx.createRadialGradient(
        x - r * 0.32,
        y - r * 0.34,
        r * 0.1,
        x + r * 0.15,
        y + r * 0.2,
        r * 1.18
      );
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.55, "#e6f0fc");
      grad.addColorStop(1, "#9eb5d4");

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

      // 구르는 각도를 시각적으로 보여주는 은은한 눈결 반점 2개
      if (r >= 9) {
        ctx.fillStyle = "rgba(155, 182, 215, 0.28)";
        for (let i = 0; i < 2; i++) {
          const a = angle + i * 2.3;
          const sx = x + Math.cos(a) * r * 0.42;
          const sy = y + Math.sin(a) * r * 0.42;
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(1.2, r * 0.11), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 가로등 빛 영역 안에서는 따뜻한 호박빛 림 반사 추가
      if (lightZone) {
        const dist = Math.hypot(x - lightZone.x, y - lightZone.y);
        if (dist < lightZone.radius * 1.1) {
          const warmth = Math.max(0, 1 - dist / (lightZone.radius * 1.1)) * 0.25;
          ctx.fillStyle = "rgba(255, 206, 130, " + warmth.toFixed(3) + ")";
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 연타 피격 균열선 렌더링
      if (cracks && cracks.length > 0 && r >= 6) {
        ctx.strokeStyle = "rgba(62, 88, 128, 0.58)";
        ctx.lineWidth = Math.max(1.1, r * 0.055);
        ctx.lineCap = "round";
        for (let c = 0; c < cracks.length; c++) {
          const cr = cracks[c];
          const sx = x + Math.cos(cr.angle) * r * 0.82;
          const sy = y + Math.sin(cr.angle) * r * 0.82;
          const innerR = Math.max(0.1, 0.82 - cr.len);
          const mx = x + Math.cos(cr.angle + cr.bend * 0.45) * r * ((0.82 + innerR) * 0.52);
          const my = y + Math.sin(cr.angle + cr.bend * 0.45) * r * ((0.82 + innerR) * 0.52);
          const ex = x + Math.cos(cr.angle + cr.bend) * r * innerR;
          const ey = y + Math.sin(cr.angle + cr.bend) * r * innerR;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(mx, my);
          ctx.lineTo(ex, ey);
          ctx.stroke();
        }
      }

      // 타격 순간의 차가운 백색 플래시
      if (hitFlash && hitFlash > 0.02) {
        ctx.fillStyle = "rgba(255, 255, 255, " + (hitFlash * 0.42).toFixed(3) + ")";
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 눈송이 맞아 서서히 복구될 때 은은한 설면 광택 테두리
      if (healGlow && healGlow > 0.02) {
        ctx.fillStyle = "rgba(205, 238, 255, " + (healGlow * 0.26).toFixed(3) + ")";
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "rgba(225, 245, 255, " + (healGlow * 0.45).toFixed(3) + ")";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(x, y, r + 1.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    /**
     * 나뭇가지 팔, 당근 코, 바람에 나부끼는 목도리, 모자를 갖춘 눈사람 렌더링
     */
    _drawSnowman(ctx, sm, time, lightZone, overridePos) {
      const shakeMag = (sm.hitShake || 0) * 4.5;
      const shakeX = shakeMag > 0.05 ? Math.sin((time || 0) * 65 + sm.u * 20) * shakeMag : 0;
      const baseR = sm.baseRadius;
      const headR = sm.headRadius;
      const topR = sm.topRadius || 0;

      const x = overridePos ? overridePos.x : sm.u * this.width + shakeX;
      const clampedU = Math.max(0, Math.min(1, x / Math.max(1, this.width)));
      const groundY = overridePos ? this._getSnowSurfaceY(clampedU) : this._getSnowSurfaceY(sm.u);
      const baseY = overridePos
        ? overridePos.baseY
        : groundY - baseR * 0.72 + (sm.dropY || 0);
      const midY = baseY - baseR * 0.75 - headR * 0.72;

      const drawHeadR = topR > 0 ? topR : headR;
      const headY = topR > 0 ? midY - headR * 0.75 - topR * 0.72 : midY;

      // 들어 올렸거나 공중에 떠 있을 때 바닥 접지 그림자
      const liftPx = Math.max(0, groundY - baseR * 0.72 - baseY);
      if (overridePos || (sm.dropY || 0) < -4) {
        const shadowScale = Math.max(0.35, 1 - liftPx / 260);
        const shadowAlpha = Math.max(0.08, 0.28 - liftPx / 900);
        ctx.fillStyle = "rgba(6, 12, 24, " + shadowAlpha.toFixed(3) + ")";
        ctx.beginPath();
        ctx.arc(x, groundY + 1, baseR * 0.68 * shadowScale, 0, Math.PI * 2);
        ctx.fill();
      }

      // 나뭇가지 양팔 (몸통 뒤/옆에서 뻗어 나옴)
      const armAnchorY = baseY - baseR * 0.25;
      ctx.strokeStyle = "#4b3626";
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(1.8, baseR * 0.09);

      // 왼팔 + 잔가지
      ctx.beginPath();
      ctx.moveTo(x - baseR * 0.78, armAnchorY);
      ctx.lineTo(x - baseR * 1.55, armAnchorY - baseR * 0.45);
      ctx.moveTo(x - baseR * 1.25, armAnchorY - baseR * 0.28);
      ctx.lineTo(x - baseR * 1.42, armAnchorY - baseR * 0.65);
      ctx.stroke();

      // 오른팔 + 잔가지
      ctx.beginPath();
      ctx.moveTo(x + baseR * 0.78, armAnchorY);
      ctx.lineTo(x + baseR * 1.55, armAnchorY - baseR * 0.5);
      ctx.moveTo(x + baseR * 1.25, armAnchorY - baseR * 0.31);
      ctx.lineTo(x + baseR * 1.46, armAnchorY - baseR * 0.66);
      ctx.stroke();

      const cracks = sm.cracks || [];
      const baseCracks = cracks.filter((c) => c.part === "base");
      const headCracks = cracks.filter((c) => c.part === "head");
      const topCracks = cracks.filter((c) => c.part === "top");
      const flash = sm.hitFlash || 0;
      const healGlow = sm.healGlow || 0;
      const sway = overridePos ? overridePos.sway || 0 : 0;
      const tiltEff = sm.tilt + sway;

      // 1단 몸통 (및 선택적 2단/3단 눈덩이)
      this._drawSnowball(ctx, x, baseY, baseR, 0.4, lightZone, baseCracks, flash, healGlow);
      if (topR > 0) {
        this._drawSnowball(ctx, x + tiltEff * 8, midY, headR, 1.1, lightZone, headCracks, flash, healGlow);
        this._drawSnowball(ctx, x + tiltEff * 14, headY, topR, 1.8, lightZone, topCracks, flash, healGlow);
      } else {
        this._drawSnowball(ctx, x + tiltEff * 10, headY, headR, 1.2, lightZone, headCracks, flash, healGlow);
      }

      const headX = x + tiltEff * (topR > 0 ? 14 : 10);

      // 몸통 까만 단추 3개
      ctx.fillStyle = "#141923";
      for (let b = -1; b <= 1; b++) {
        ctx.beginPath();
        ctx.arc(x, baseY + b * baseR * 0.32, Math.max(1.6, baseR * 0.09), 0, Math.PI * 2);
        ctx.fill();
      }

      // 목도리 (목에 감긴 띠 + 바람 방향/세기에 맞춰 살랑이는 끝자락)
      const neckY = topR > 0 ? headY + topR * 0.72 : baseY - baseR * 0.78;
      const neckW = (topR > 0 ? topR : headR) * 1.55;
      const scarfH = Math.max(4, baseR * 0.22);

      ctx.fillStyle = sm.scarfColor;
      ctx.fillRect(headX - neckW * 0.5, neckY - scarfH * 0.4, neckW, scarfH);

      // 바람에 나부끼는 목도리 끝자락
      const flutter = Math.sin(time * (2.6 + this.currentWindFactor * 4.5) + sm.u * 10);
      const tailDir = this.windDirection;
      const tailLen = baseR * (0.65 + this.currentWindFactor * 0.75);
      const tailStartX = headX + tailDir * neckW * 0.24;
      const tailStartY = neckY + scarfH * 0.3;
      const tailEndX = tailStartX + tailDir * tailLen + flutter * 4;
      const tailEndY = tailStartY + baseR * 0.55 - this.currentWindFactor * baseR * 0.22 + flutter * 3;

      ctx.strokeStyle = sm.scarfColor;
      ctx.lineWidth = Math.max(4, scarfH * 0.9);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(tailStartX, tailStartY);
      ctx.quadraticCurveTo(
        tailStartX + tailDir * tailLen * 0.55,
        tailStartY + baseR * 0.2 + flutter * 2,
        tailEndX,
        tailEndY
      );
      ctx.stroke();

      // 얼굴 (조약돌 눈 2개 + 미소 점들 + 당근 코)
      const eyeY = headY - drawHeadR * 0.16;
      const eyeOffsetX = drawHeadR * 0.32;
      const eyeR = Math.max(1.4, drawHeadR * 0.1);
      ctx.fillStyle = "#141923";
      ctx.beginPath();
      ctx.arc(headX - eyeOffsetX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.arc(headX + eyeOffsetX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.fill();

      // 미소 점 4개
      for (let m = -1.5; m <= 1.5; m += 1) {
        const mx = headX + m * drawHeadR * 0.16;
        const my = headY + drawHeadR * 0.38 - Math.abs(m) * drawHeadR * 0.05;
        ctx.beginPath();
        ctx.arc(mx, my, Math.max(1, drawHeadR * 0.055), 0, Math.PI * 2);
        ctx.fill();
      }

      // 주황색 삼각 당근 코
      ctx.fillStyle = "#ef7b2c";
      ctx.beginPath();
      ctx.moveTo(headX, headY + drawHeadR * 0.04);
      ctx.lineTo(headX + drawHeadR * 0.52, headY + drawHeadR * 0.15);
      ctx.lineTo(headX, headY + drawHeadR * 0.22);
      ctx.closePath();
      ctx.fill();

      // 모자 (파손으로 떨어지지 않았을 때만 표시)
      if (!sm.hatDetached) {
        if (sm.hatType === "tophat") {
          const brimW = drawHeadR * 1.95;
          const brimH = Math.max(3, drawHeadR * 0.22);
          const crownW = drawHeadR * 1.25;
          const crownH = drawHeadR * 0.85;
          const hatY = headY - drawHeadR * 0.78;

          ctx.fillStyle = "#181d26";
          ctx.fillRect(headX - brimW * 0.5, hatY - brimH * 0.5, brimW, brimH);
          ctx.fillRect(headX - crownW * 0.5, hatY - crownH, crownW, crownH);
          ctx.fillStyle = sm.scarfColor;
          ctx.fillRect(
            headX - crownW * 0.5,
            hatY - brimH * 0.5 - Math.max(2, crownH * 0.2),
            crownW,
            Math.max(2, crownH * 0.2)
          );
        } else if (sm.hatType === "beanie") {
          const hatBaseY = headY - drawHeadR * 0.52;
          ctx.fillStyle = sm.scarfColor;
          ctx.beginPath();
          ctx.arc(headX, hatBaseY, drawHeadR * 0.82, Math.PI, 0);
          ctx.closePath();
          ctx.fill();

          // 털모자 접힌 테두리 & 위쪽 흰 방울
          ctx.fillStyle = "#eef4fc";
          ctx.fillRect(
            headX - drawHeadR * 0.88,
            hatBaseY - drawHeadR * 0.12,
            drawHeadR * 1.76,
            Math.max(3, drawHeadR * 0.24)
          );
          ctx.beginPath();
          ctx.arc(headX, hatBaseY - drawHeadR * 0.88, Math.max(3, drawHeadR * 0.24), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    /**
     * 눈 자국, 눈사람, 눈덩이, 던진 눈덩이, 새총 궤적, 파편 렌더링
     */
    drawSnowObjects(ctx, time, lightZone) {
      if (this.width <= 0 || this.height <= 0) return;

      // 1. 허공/배경에 찍힌 눈덩이 자국 렌더링
      for (let i = 0; i < this.snowSplats.length; i++) {
        const sp = this.snowSplats[i];
        const alpha = Math.max(0, Math.min(0.68, (sp.life / sp.maxLife) * 0.68));
        ctx.globalAlpha = alpha;
        ctx.fillStyle = "#edf4ff";
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.radius * 0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha * 0.72;
        for (let d = 0; d < sp.drops.length; d++) {
          const dr = sp.drops[d];
          const dx = sp.x + Math.cos(dr.angle) * sp.radius * dr.distRatio;
          const dy = sp.y + Math.sin(dr.angle) * sp.radius * dr.distRatio;
          ctx.beginPath();
          ctx.arc(dx, dy, sp.radius * dr.sizeRatio, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      // 2. 완성된 눈사람 렌더링
      for (let i = 0; i < this.snowmen.length; i++) {
        this._drawSnowman(ctx, this.snowmen[i], time || 0, lightZone);
      }

      // 3. 바닥에 놓인 단일 눈덩이 렌더링
      for (let i = 0; i < this.placedBalls.length; i++) {
        const b = this.placedBalls[i];
        const shakeMag = (b.hitShake || 0) * 4.0;
        const bx = b.u * this.width + (shakeMag > 0.05 ? Math.sin((time || 0) * 70 + i) * shakeMag : 0);
        this._drawSnowball(ctx, bx, b.y, b.radius, b.angle, lightZone, b.cracks, b.hitFlash, b.healGlow);
      }

      // 3-1. 손으로 들어 올린 눈사람 렌더링
      if (this.draggingSnowman) {
        const drag = this.draggingSnowman;
        this._drawSnowman(ctx, drag.snowman, time || 0, lightZone, {
          x: drag.x,
          baseY: drag.baseY,
          sway: drag.sway
        });
      }

      // 4. 던져져 비행 중인 눈덩이 렌더링
      for (let i = 0; i < this.thrownBalls.length; i++) {
        const tb = this.thrownBalls[i];
        this._drawSnowball(ctx, tb.x, tb.y, tb.radius, tb.angle, lightZone);
      }

      // 5. 현재 좌클릭으로 굴리거나 들고 있는 눈덩이 & 합체/가속 투척 가이드 표시
      if (this.rollingBall) {
        const rb = this.rollingBall;
        if (rb.snappedTarget) {
          const tgt = rb.snappedTarget;
          ctx.strokeStyle = "rgba(255, 214, 152, 0.72)";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(tgt.x, tgt.y, rb.radius + 3, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          const rbU = Math.max(0, Math.min(1, rb.x / Math.max(1, this.width)));
          const rbSurfaceY = this._getSnowSurfaceY(rbU);
          if (rb.radius >= 9 && rb.y < rbSurfaceY - rb.radius * 1.15) {
            const vel = this._getThrowVelocity();
            if (Math.hypot(vel.vx, vel.vy) > 130) {
              const massScale = 1.22 - (rb.radius / 44) * 0.28;
              const gravity = 460;
              ctx.fillStyle = "rgba(236, 245, 255, 0.75)";
              for (let step = 1; step <= 6; step++) {
                const pt = step * 0.055;
                const px = rb.x + vel.vx * massScale * pt;
                const py = rb.y + vel.vy * massScale * pt + 0.5 * gravity * pt * pt;
                if (py > this.height) break;
                ctx.globalAlpha = Math.max(0.12, 0.62 - step * 0.08);
                ctx.beginPath();
                ctx.arc(px, py, Math.max(1.5, 3.2 - step * 0.25), 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.globalAlpha = 1;
            }
          }
        }
        this._drawSnowball(ctx, rb.x, rb.y, rb.radius, rb.angle, lightZone, rb.cracks);
      }

      // 6. 공중 스윙 투척 궤적 & 쥔 눈덩이 렌더링
      if (this.aimThrow && this.aimThrow.active) {
        const aim = this.aimThrow;
        const trail = aim.trail || [];
        if (trail.length > 0) {
          ctx.fillStyle = "rgba(230, 242, 255, 0.55)";
          for (let tIdx = 0; tIdx < trail.length; tIdx++) {
            const tp = trail[tIdx];
            const ratio = (tIdx + 1) / trail.length;
            ctx.globalAlpha = ratio * 0.28;
            ctx.beginPath();
            ctx.arc(tp.x, tp.y, aim.radius * (0.28 + ratio * 0.35), 0, Math.PI * 2);
            ctx.fill();
          }
        }

        const vel = this._getThrowVelocity();
        if (Math.hypot(vel.vx, vel.vy) > 110) {
          const gravity = 460;
          ctx.fillStyle = "rgba(236, 245, 255, 0.85)";
          for (let step = 1; step <= 6; step++) {
            const pt = step * 0.055;
            const px = aim.curX + vel.vx * 1.12 * pt;
            const py = aim.curY + vel.vy * 1.12 * pt + 0.5 * gravity * pt * pt;
            if (py > this.height) break;
            ctx.globalAlpha = Math.max(0.14, 0.68 - step * 0.09);
            ctx.beginPath();
            ctx.arc(px, py, Math.max(1.6, 3.4 - step * 0.26), 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
        this._drawSnowball(ctx, aim.curX, aim.curY, aim.radius, aim.angle || 0, lightZone);
      }

      // 7. 부서지며 튀는 눈 파편(조각) 렌더링
      for (let i = 0; i < this.snowChunks.length; i++) {
        const ch = this.snowChunks[i];
        const alpha = Math.max(0, Math.min(1, ch.life / ch.maxLife));
        const r = ch.size;
        const c = Math.cos(ch.rot);
        const s = Math.sin(ch.rot);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = ch.color || "#eef5ff";
        ctx.beginPath();
        ctx.moveTo(ch.x + c * r, ch.y + s * r);
        ctx.lineTo(ch.x - s * r * 0.72, ch.y + c * r * 0.72);
        ctx.lineTo(ch.x - c * r, ch.y - s * r);
        ctx.lineTo(ch.x + s * r * 0.72, ch.y - c * r * 0.72);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    _traceNormalizedRidge(ctx, surface, startX, spanW, baseLine, maxPx) {
      const h = surface.heights;
      const len = h.length;
      const stepX = len > 1 ? spanW / (len - 1) : spanW;

      for (let i = 0; i < len - 1; i++) {
        const x0 = startX + i * stepX;
        const y0 = baseLine - h[i] * maxPx;
        const x1 = startX + (i + 1) * stepX;
        const y1 = baseLine - h[i + 1] * maxPx;
        ctx.quadraticCurveTo(x0, y0, (x0 + x1) * 0.5, (y0 + y1) * 0.5);
      }
      ctx.lineTo(startX + spanW, baseLine - h[len - 1] * maxPx);
    }

    drawAccumulation(ctx, themeId) {
      if (!this.accumulationEnabled) return;

      const surface = this.groundSurface;
      const h = surface.heights;
      const len = h.length;
      const maxPx = this._getGroundMaxPx();
      if (len < 2 || this.width <= 0 || maxPx <= 0) return;

      let hasSnow = false;
      let maxNorm = 0;
      for (let i = 0; i < len; i++) {
        if (h[i] > maxNorm) maxNorm = h[i];
        if (h[i] * maxPx > 0.35) {
          hasSnow = true;
        }
      }
      if (!hasSnow) return;

      const baseLine = this.height;
      const peakPx = Math.max(maxPx, maxNorm * maxPx);
      const snowGrad = ctx.createLinearGradient(0, Math.max(0, baseLine - peakPx), 0, baseLine + 6);
      if (themeId === "streetlight") {
        snowGrad.addColorStop(0, "rgba(235, 243, 255, 0.92)");
        snowGrad.addColorStop(0.55, "rgba(198, 214, 240, 0.94)");
        snowGrad.addColorStop(1, "rgba(130, 152, 188, 0.96)");
      } else {
        snowGrad.addColorStop(0, "rgba(232, 242, 255, 0.9)");
        snowGrad.addColorStop(0.55, "rgba(182, 204, 232, 0.92)");
        snowGrad.addColorStop(1, "rgba(116, 140, 175, 0.95)");
      }

      ctx.fillStyle = snowGrad;
      ctx.beginPath();
      ctx.moveTo(0, baseLine + 4);
      ctx.lineTo(0, baseLine - h[0] * maxPx);
      this._traceNormalizedRidge(ctx, surface, 0, this.width, baseLine, maxPx);
      ctx.lineTo(this.width, baseLine + 4);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = "rgba(245, 250, 255, 0.45)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, baseLine - h[0] * maxPx);
      this._traceNormalizedRidge(ctx, surface, 0, this.width, baseLine, maxPx);
      ctx.stroke();
    }
  }

  SnowGaze.SnowEngine = SnowEngine;
})(window);
