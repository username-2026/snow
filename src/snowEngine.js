(function (global) {
  "use strict";

  const SnowGaze = (global.SnowGaze = global.SnowGaze || {});

  /**
   * 다층 입체 눈송이 물리 엔진, 블리자드 바람(좌/우), 마우스 눈 퍼올리기 & 정규화 적설 렌더러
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

      // 파티클, 흩날리는 눈가루 입자, 퍼올리기 상태 및 정규화 바닥 적설 표면
      this.flakes = [];
      this.kickParticles = [];
      this.targetCount = 240;
      this.groundSurface = this._createSurface(160);
      this.currentWindFactor = 0.25;
      this.scoop = {
        active: false,
        amount: 0,
        x: 0,
        y: 0,
        moved: false
      };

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
      this.scoop.active = false;
      this.scoop.amount = 0;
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

    _getGroundMaxPx() {
      return Math.min(this.height * 0.11, Math.max(28, this.height * 0.085));
    }

    /**
     * 튀어 오르거나 퍼올려져 날아가는 눈 입자 생성 (carryAmount > 0 이면 착지 시 재적설)
     */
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
     * 특정 위치 주변의 바닥 눈을 파내고 그 양을 반환 (퍼올리기·파내기 공용)
     */
    _carveSnowAt(x, radiusPx, power, pushDir) {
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
     * 마우스/터치 드래그로 바닥 눈 퍼올리기 시작
     */
    startScoop(x, y) {
      if (!this.mouseInteractive || !this.accumulationEnabled || this.reducedMotion) return false;
      if (this.width <= 0 || this.height <= 0 || x < 0 || x > this.width) return false;

      const maxPx = this._getGroundMaxPx();
      const u = x / Math.max(1, this.width);
      const localSnowPx = this._sampleSurface(this.groundSurface, u) * maxPx;
      const surfaceY = this.height - localSnowPx;

      if (y < surfaceY - 56 || localSnowPx < 0.8) return false;

      this.scoop.active = true;
      this.scoop.amount = 0;
      this.scoop.x = x;
      this.scoop.y = y;
      this.scoop.moved = false;

      const carved = this._carveSnowAt(x, 42, 0.08, 0);
      if (carved > 0) {
        this.scoop.amount = Math.min(1.0, carved * 0.45);
      }
      return true;
    }

    /**
     * 드래그 중 바닥 눈을 계속 퍼올리거나 공중으로 눈 뭉치를 들어 올림
     */
    moveScoop(x, y) {
      if (!this.scoop.active) return;

      const dx = x - this.scoop.x;
      const dy = y - this.scoop.y;
      if (Math.hypot(dx, dy) > 2) {
        this.scoop.moved = true;
      }
      this.scoop.x = x;
      this.scoop.y = y;

      const maxPx = this._getGroundMaxPx();
      const u = Math.max(0, Math.min(1, x / Math.max(1, this.width)));
      const localTopY = this.height - this._sampleSurface(this.groundSurface, u) * maxPx;

      if (y >= localTopY - 48 && this.scoop.amount < 1.0) {
        const carved = this._carveSnowAt(x, 46, 0.095, 0);
        if (carved > 0) {
          this.scoop.amount = Math.min(1.0, this.scoop.amount + carved * 0.48);
          this._spawnSnowPuff(
            x + (Math.random() - 0.5) * 20,
            Math.min(this.height - 2, localTopY + 2),
            dx * 1.8 + (Math.random() - 0.5) * 45,
            -45 - Math.random() * 55,
            1.6 + Math.random() * 2.0,
            0.0025
          );
        }
      }
    }

    /**
     * 마우스 버튼/터치를 떼면 퍼올린 눈 뭉치를 커서 이동 방향으로 던져 흩뿌림
     */
    releaseScoop() {
      if (!this.scoop.active) return;
      const amount = this.scoop.amount;
      const sx = this.scoop.x;
      const sy = this.scoop.y;
      this.scoop.active = false;
      this.scoop.amount = 0;

      if (amount <= 0.01) return;

      const count = Math.min(52, Math.max(14, Math.round(amount * 52)));
      const perParticleCarry = Math.min(0.014, Math.max(0.0025, (amount * 0.45) / count));
      const baseVx = this.pointer.vx * 0.75;
      const baseVy = Math.min(-55, this.pointer.vy * 0.65 - 75);

      for (let i = 0; i < count; i++) {
        const spreadAngle = (Math.random() - 0.5) * Math.PI * 0.75;
        const speedBoost = 0.65 + Math.random() * 0.75;
        const vx = baseVx * speedBoost + Math.sin(spreadAngle) * 110;
        const vy = baseVy * speedBoost - Math.random() * 85;
        this._spawnSnowPuff(
          sx + (Math.random() - 0.5) * 20,
          Math.min(this.height - 4, sy + (Math.random() - 0.5) * 16),
          vx,
          vy,
          2.0 + Math.random() * 2.6,
          perParticleCarry
        );
      }
    }

    /**
     * 버튼을 누르지 않은 일반 커서 훑기로 바닥 눈 파내기 & 위로 쓸어 퍼올리기
     */
    _interactWithGroundSnow(dt, windPxPerSec) {
      if (!this.mouseInteractive || !this.accumulationEnabled || this.reducedMotion || !this.pointer.active) {
        return;
      }
      if (this.scoop.active) return;

      const speed = Math.hypot(this.pointer.vx, this.pointer.vy);
      if (speed <= 8) return;

      const maxPx = this._getGroundMaxPx();
      const pointerX = this.pointer.x;
      const pointerY = this.pointer.y;
      if (pointerX < 0 || pointerX > this.width) {
        return;
      }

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

    /**
     * 흩날리는 눈 입자 업데이트 & 착지 시 바닥에 재적설
     */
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

        // 퍼올려 던진 눈 입자가 바닥 표면에 닿으면 해당 위치에 다시 쌓임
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

    update(dt, time) {
      if (this.width <= 0 || this.height <= 0) return;

      const motionScale = this.reducedMotion ? 0.45 : 1;
      const effectiveDt = dt * motionScale;

      // 저풍속에서는 잔잔하고 중·고풍속에서는 블리자드급으로 강해지는 비선형 커브 + 좌/우 방향 적용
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
            const ry = this.height - snowNorm * groundMaxPx;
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

    /**
     * 눈송이 렌더링 (고속 꼬리 효과 없이 깨끗하고 부드러운 눈송이만 렌더링)
     */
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

      // 전경 레이어에서 흩날리는 눈가루 입자 및 커서에 퍼올린 눈 뭉치 렌더링
      if (layer !== "back") {
        for (let i = 0; i < this.kickParticles.length; i++) {
          const kp = this.kickParticles[i];
          const alpha = Math.max(0, Math.min(0.95, (kp.life / kp.maxLife) * 0.88));
          const sz = kp.radius * 2.5;
          const half = sz * 0.5;
          ctx.globalAlpha = alpha;
          ctx.drawImage(this.whiteSprites[kp.spriteIndex], kp.x - half, kp.y - half, sz, sz);
        }

        if (this.scoop.active && this.scoop.amount > 0.015) {
          const clumpSize = 18 + this.scoop.amount * 34;
          const halfClump = clumpSize * 0.5;
          ctx.globalAlpha = Math.min(0.95, 0.55 + this.scoop.amount * 0.4);
          ctx.drawImage(
            this.whiteSprites[2],
            this.scoop.x - halfClump,
            this.scoop.y - halfClump,
            clumpSize,
            clumpSize
          );
          ctx.globalAlpha = 0.85;
          ctx.drawImage(
            this.whiteSprites[1],
            this.scoop.x - halfClump * 0.72,
            this.scoop.y - halfClump * 0.72,
            clumpSize * 0.72,
            clumpSize * 0.72
          );
        }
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
