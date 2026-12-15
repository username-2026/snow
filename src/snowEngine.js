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
      this.placedBalls = [];
      this.snowmen = [];
      this.thrownBalls = [];
      this.rollingBall = null;
      this.targetCount = 240;
      this.groundSurface = this._createSurface(160);
      this.currentWindFactor = 0.25;

      // 마우스/터치 상호작용 상태
      this.pointer = {
        x: -9999,
        y: -9999,
        vx: 0,
        vy: 0,
        active: false,
        lastMoveTime: 0
      };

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
        for (let i = 0; i < this.thrownBalls.length; i++) {
          this.thrownBalls[i].x *= scaleX;
          this.thrownBalls[i].y *= scaleY;
        }
        for (let i = 0; i < this.placedBalls.length; i++) {
          this.placedBalls[i].y = this._getSnowSurfaceY(this.placedBalls[i].u) - this.placedBalls[i].radius * 0.72;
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

    clearAccumulation() {
      this.groundSurface.heights.fill(0);
      this._fillDriftProfile(this.groundSurface.driftProfile);
      this.kickParticles.length = 0;
      this.placedBalls.length = 0;
      this.snowmen.length = 0;
      this.thrownBalls.length = 0;
      this.rollingBall = null;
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
     * 좌클릭 시작: 기존 눈덩이 집어 들기 또는 바닥에서 새 눈덩이 굴리기 시작
     */
    startScoop(x, y) {
      if (!this.mouseInteractive || this.reducedMotion) return false;
      if (this.width <= 0 || this.height <= 0 || x < 0 || x > this.width) return false;

      // 1. 기존에 바닥에 놓인 눈덩이 집기
      for (let i = this.placedBalls.length - 1; i >= 0; i--) {
        const b = this.placedBalls[i];
        const bx = b.u * this.width;
        const dist = Math.hypot(x - bx, y - b.y);
        if (dist <= b.radius + 16) {
          this.placedBalls.splice(i, 1);
          this.rollingBall = {
            x: x,
            y: y,
            radius: b.radius,
            angle: b.angle,
            rolledDist: 20,
            fromPlaced: true,
            snappedTarget: null
          };
          return true;
        }
      }

      // 2. 바닥 눈 영역에서 새 눈덩이 씨앗 굴리기 시작
      const u = x / Math.max(1, this.width);
      const surfaceY = this._getSnowSurfaceY(u);
      const minStartY = Math.min(surfaceY - 56, this.height - 96);
      if (y < minStartY) return false;

      this._carveSnowAt(x, 26, 0.04, 0);
      this.rollingBall = {
        x: x,
        y: y,
        radius: 7,
        angle: 0,
        rolledDist: 0,
        fromPlaced: false,
        snappedTarget: null
      };
      return true;
    }

    /**
     * 좌클릭 드래그: 바닥에서 돌돌 굴려 눈덩이를 키우고, 위로 들어 올리면 합체 타겟 감지
     */
    moveScoop(x, y) {
      const ball = this.rollingBall;
      if (!ball) return;

      const dx = x - ball.x;
      const dy = y - ball.y;
      const dist = Math.hypot(dx, dy);

      ball.x = x;
      ball.y = y;
      ball.rolledDist += dist;

      const u = Math.max(0, Math.min(1, x / Math.max(1, this.width)));
      const localTopY = this._getSnowSurfaceY(u);

      // 바닥 눈 표면 근처에서 움직이면 돌돌 굴러가며 눈덩이가 커짐
      if (y >= localTopY - ball.radius - 36 && dist > 0.5) {
        ball.angle += dx / Math.max(8, ball.radius);
        const carved = this._carveSnowAt(
          x,
          Math.max(24, ball.radius * 1.3),
          Math.min(0.11, dist * 0.0022),
          0
        );
        const growth = dist * 0.14 + carved * 36;
        ball.radius = Math.min(44, ball.radius + growth);

        if (dist > 3 && Math.random() < 0.65) {
          this._spawnSnowPuff(
            x - Math.sign(dx || 1) * ball.radius * 0.5 + (Math.random() - 0.5) * 10,
            Math.min(this.height - 2, localTopY + 1),
            -dx * 0.4 + (Math.random() - 0.5) * 35,
            -25 - Math.random() * 40,
            1.4 + Math.random() * 1.8,
            0
          );
        }
      } else if (dist > 0.5) {
        ball.angle += dx * 0.02;
      }

      ball.snappedTarget = ball.radius >= 9 ? this._findMergeTarget(x, y, ball.radius) : null;
    }

    /**
     * 좌클릭 해제: 눈사람 합체, 빠르게 던지기, 바닥 안착, 또는 가벼운 눈가루
     */
    releaseScoop() {
      const ball = this.rollingBall;
      if (!ball) return;
      this.rollingBall = null;

      const target = ball.radius >= 9 ? this._findMergeTarget(ball.x, ball.y, ball.radius) : null;

      // 1. 다른 눈덩이 또는 2단 눈사람 위에 올려 눈사람 만들기
      if (target) {
        if (target.type === "ball") {
          const baseBall = this.placedBalls.splice(target.index, 1)[0];
          const rA = baseBall.radius;
          const rB = ball.radius;
          const baseRadius = Math.max(14, Math.max(rA, rB * 1.05));
          const headRadius = Math.max(10, Math.min(rB, baseRadius * 0.8));

          this._pushSnowman({
            u: baseBall.u,
            baseRadius: baseRadius,
            headRadius: headRadius,
            topRadius: 0,
            scarfColor: SCARF_COLORS[Math.floor(Math.random() * SCARF_COLORS.length)],
            hatType: HAT_TYPES[Math.floor(Math.random() * HAT_TYPES.length)],
            tilt: (Math.random() - 0.5) * 0.08
          });
          this._spawnCelebrateBurst(baseBall.u * this.width, target.y, 18);
          return;
        }

        if (target.type === "snowman") {
          const sm = this.snowmen[target.index];
          sm.topRadius = Math.max(8, Math.min(ball.radius, sm.headRadius * 0.76));
          this._spawnCelebrateBurst(sm.u * this.width, target.y, 14);
          return;
        }
      }

      // 2. 공중에서 빠르게 스냅하여 던지기
      const throwSpeed = Math.hypot(this.pointer.vx, this.pointer.vy);
      const u = Math.max(0.02, Math.min(0.98, ball.x / Math.max(1, this.width)));
      const surfaceY = this._getSnowSurfaceY(u);
      const isLifted = ball.y < surfaceY - ball.radius * 1.25;

      if (ball.radius >= 9 && throwSpeed > 220 && isLifted) {
        this.thrownBalls.push({
          x: ball.x,
          y: ball.y,
          vx: this.pointer.vx * 1.15,
          vy: Math.min(-45, this.pointer.vy * 0.95 - 40),
          radius: ball.radius,
          angle: ball.angle
        });
        return;
      }

      // 3. 일정 크기 이상 굴린 눈덩이는 바닥에 내려놓기
      if (ball.radius >= 9 || ball.fromPlaced) {
        if (this.placedBalls.length >= 10) {
          this.placedBalls.shift();
        }
        this.placedBalls.push({
          u: u,
          y: Math.min(ball.y, surfaceY - ball.radius * 0.72),
          vy: 0,
          radius: ball.radius,
          angle: ball.angle,
          settled: false
        });
        return;
      }

      // 4. 굴리지 않고 짧게 클릭만 했을 때는 눈가루 톡 튀기
      this._spawnCelebrateBurst(ball.x, Math.min(this.height - 2, surfaceY), 10);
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
      const snowman = {
        u: bestU,
        baseRadius: baseRadius,
        headRadius: headRadius,
        topRadius: 0,
        scarfColor: SCARF_COLORS[Math.floor(Math.random() * SCARF_COLORS.length)],
        hatType: HAT_TYPES[Math.floor(Math.random() * HAT_TYPES.length)],
        tilt: (Math.random() - 0.5) * 0.08
      };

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
      if (this.rollingBall) return;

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

      const carvedSum = this._carveSnowAt(x, 38, 0.16, 0);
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
     * 놓여진 눈덩이 바닥 추종 & 던진 눈덩이 포물선 물리 업데이트
     */
    _updateSnowObjects(dt, windPxPerSec) {
      const gravity = 460;

      // 바닥에 놓인 눈덩이가 눈 표면에 부드럽게 안착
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
      }

      // 던진 눈덩이 포물선 비행 및 충돌 폭발
      for (let i = this.thrownBalls.length - 1; i >= 0; i--) {
        const tb = this.thrownBalls[i];
        tb.vx += (windPxPerSec * 0.35 - tb.vx) * Math.min(1, dt * 0.6);
        tb.vy += gravity * dt;
        tb.x += tb.vx * dt;
        tb.y += tb.vy * dt;
        tb.angle += tb.vx * dt * 0.04;

        if (tb.x < -80 || tb.x > this.width + 80 || tb.y > this.height + 60) {
          this.thrownBalls.splice(i, 1);
          continue;
        }

        const u = Math.max(0, Math.min(1, tb.x / Math.max(1, this.width)));
        const surfaceY = this._getSnowSurfaceY(u);
        if (tb.y + tb.radius * 0.5 >= surfaceY && tb.vy > 0) {
          const burstCount = Math.min(36, Math.max(12, Math.round(tb.radius * 1.1)));
          const carry = Math.min(0.015, (tb.radius * 0.008) / burstCount);
          for (let p = 0; p < burstCount; p++) {
            const ang = -Math.PI * (0.08 + Math.random() * 0.84);
            const spd = 70 + Math.random() * 140;
            this._spawnSnowPuff(
              tb.x + (Math.random() - 0.5) * tb.radius,
              surfaceY - 2,
              Math.cos(ang) * spd + tb.vx * 0.25,
              Math.sin(ang) * spd,
              1.8 + Math.random() * 2.4,
              carry
            );
          }
          this.thrownBalls.splice(i, 1);
        }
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
     * 입체 음영과 회전 결이 살아있는 눈덩이 한 개 그리기
     */
    _drawSnowball(ctx, x, y, r, angle, lightZone) {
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
    }

    /**
     * 나뭇가지 팔, 당근 코, 바람에 나부끼는 목도리, 모자를 갖춘 눈사람 렌더링
     */
    _drawSnowman(ctx, sm, time, lightZone) {
      const x = sm.u * this.width;
      const baseR = sm.baseRadius;
      const headR = sm.headRadius;
      const topR = sm.topRadius || 0;

      const baseY = this._getSnowSurfaceY(sm.u) - baseR * 0.72;
      const midY = baseY - baseR * 0.75 - headR * 0.72;

      const drawHeadR = topR > 0 ? topR : headR;
      const headY = topR > 0 ? midY - headR * 0.75 - topR * 0.72 : midY;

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

      // 1단 몸통 (및 선택적 2단/3단 눈덩이)
      this._drawSnowball(ctx, x, baseY, baseR, 0.4, lightZone);
      if (topR > 0) {
        this._drawSnowball(ctx, x + sm.tilt * 8, midY, headR, 1.1, lightZone);
        this._drawSnowball(ctx, x + sm.tilt * 14, headY, topR, 1.8, lightZone);
      } else {
        this._drawSnowball(ctx, x + sm.tilt * 10, headY, headR, 1.2, lightZone);
      }

      const headX = x + sm.tilt * (topR > 0 ? 14 : 10);

      // 몸통 까만 단추 3개
      ctx.fillStyle = "#141923";
      for (let b = -1; b <= 1; b++) {
        ctx.beginPath();
        ctx.arc(x, baseY + b * baseR * 0.32, Math.max(1.6, baseR * 0.09), 0, Math.PI * 2);
        ctx.fill();
      }

      // 목도리 (목에 감긴 띠 + 바람 방향/세기에 맞춰 살랑이는 끝자락)
      const neckR = topR > 0 ? headR : headR;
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

      // 모자 (클래식 중절모 또는 방울 털모자)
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
        ctx.fillRect(headX - crownW * 0.5, hatY - brimH * 0.5 - Math.max(2, crownH * 0.2), crownW, Math.max(2, crownH * 0.2));
      } else if (sm.hatType === "beanie") {
        const hatBaseY = headY - drawHeadR * 0.52;
        ctx.fillStyle = sm.scarfColor;
        ctx.beginPath();
        ctx.arc(headX, hatBaseY, drawHeadR * 0.82, Math.PI, 0);
        ctx.closePath();
        ctx.fill();

        // 털모자 접힌 테두리 & 위쪽 흰 방울
        ctx.fillStyle = "#eef4fc";
        ctx.fillRect(headX - drawHeadR * 0.88, hatBaseY - drawHeadR * 0.12, drawHeadR * 1.76, Math.max(3, drawHeadR * 0.24));
        ctx.beginPath();
        ctx.arc(headX, hatBaseY - drawHeadR * 0.88, Math.max(3, drawHeadR * 0.24), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    /**
     * 안착된 눈덩이, 완성된 눈사람, 던진 눈덩이, 현재 굴리고 있는 눈덩이 렌더링
     */
    drawSnowObjects(ctx, time, lightZone) {
      if (this.width <= 0 || this.height <= 0) return;

      // 1. 완성된 눈사람 렌더링
      for (let i = 0; i < this.snowmen.length; i++) {
        this._drawSnowman(ctx, this.snowmen[i], time || 0, lightZone);
      }

      // 2. 바닥에 놓인 단일 눈덩이 렌더링
      for (let i = 0; i < this.placedBalls.length; i++) {
        const b = this.placedBalls[i];
        this._drawSnowball(ctx, b.u * this.width, b.y, b.radius, b.angle, lightZone);
      }

      // 3. 던져져 비행 중인 눈덩이 렌더링
      for (let i = 0; i < this.thrownBalls.length; i++) {
        const tb = this.thrownBalls[i];
        this._drawSnowball(ctx, tb.x, tb.y, tb.radius, tb.angle, lightZone);
      }

      // 4. 현재 좌클릭으로 굴리거나 들고 있는 눈덩이 & 합체 가이드 표시
      if (this.rollingBall) {
        const rb = this.rollingBall;
        if (rb.snappedTarget) {
          const tgt = rb.snappedTarget;
          ctx.strokeStyle = "rgba(255, 214, 152, 0.72)";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(tgt.x, tgt.y, rb.radius + 3, 0, Math.PI * 2);
          ctx.stroke();
        }
        this._drawSnowball(ctx, rb.x, rb.y, rb.radius, rb.angle, lightZone);
      }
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
