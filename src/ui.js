(function (global) {
  "use strict";

  const SnowGaze = (global.SnowGaze = global.SnowGaze || {});

  const STORAGE_KEY = "snowgaze_settings_v1";
  const DEFAULT_SETTINGS = {
    theme: "streetlight",
    snowAmount: 55,
    windStrength: 28,
    accumulationSpeed: 100,
    windDirection: "right",
    windVolume: 55,
    fireVolume: 25,
    accumulation: true,
    unlimitedSnow: false,
    showClock: true,
    mouseInteractive: true
  };

  /**
   * 자동 숨김 도크, 우측 Sheet 설정 창, 단축키, 미니멀 시계, 수면 타이머 담당
   */
  class UIController {
    constructor(options) {
      this.snowEngine = options.snowEngine;
      this.audioEngine = options.audioEngine;
      this.scenes = options.scenes;
      this.onPauseChange = options.onPauseChange;
      this.onThemeChange = options.onThemeChange;

      this.settings = this._loadSettings();
      this.paused = false;
      this.settingsOpen = false;
      this.uiVisible = false;
      this.pointerOverUI = false;
      this.isScooping = false;
      this.suppressNextCanvasClick = false;
      this.hideTimerId = null;
      this.hintTimerId = null;

      // 수면 타이머 상태
      this.sleepTotalSeconds = 0;
      this.sleepRemainingSeconds = 0;
      this.sleepEnded = false;
      this.sleepIntervalId = null;

      this._cacheElements();
      this._bindEvents();
      this._bindReducedMotion();
      this._applyInitialSettings();
      this._startClock();
      this._showHintBriefly();
    }

    /**
     * DOM 요소 참조 캐싱
     */
    _cacheElements() {
      this.canvas = document.getElementById("snow-canvas");
      this.uiContainer = document.getElementById("ui-container");
      this.controlBar = document.getElementById("control-bar");
      this.settingsPanel = document.getElementById("settings-panel");
      this.settingsCloseBtn = document.getElementById("settings-close-btn");
      this.audioHint = document.getElementById("audio-hint");

      // 시계 및 장면 서명
      this.clockEl = document.getElementById("minimal-clock");
      this.clockTimeEl = document.getElementById("clock-time");
      this.clockDateEl = document.getElementById("clock-date");
      this.clockSceneNameEl = document.getElementById("clock-scene-name");

      // 슬립 오버레이
      this.sleepOverlay = document.getElementById("sleep-fade-overlay");
      this.sleepWakeBtn = document.getElementById("sleep-wake-btn");
      this.timerRemainingEl = document.getElementById("timer-remaining");

      // 좌측 하단 도크 버튼
      this.themeCycleBtn = document.getElementById("theme-cycle-btn");
      this.currentThemeLabel = document.getElementById("current-theme-label");
      this.soundToggleBtn = document.getElementById("sound-toggle-btn");
      this.soundIconOff = document.getElementById("sound-icon-off");
      this.soundIconOn = document.getElementById("sound-icon-on");
      this.soundStatusLabel = document.getElementById("sound-status-label");
      this.pauseBtn = document.getElementById("pause-btn");
      this.pauseIcon = document.getElementById("pause-icon");
      this.playIcon = document.getElementById("play-icon");
      this.pauseStatusLabel = document.getElementById("pause-status-label");
      this.settingsToggleBtn = document.getElementById("settings-toggle-btn");
      this.fullscreenBtn = document.getElementById("fullscreen-btn");
      this.fsEnterIcon = document.getElementById("fs-enter-icon");
      this.fsExitIcon = document.getElementById("fs-exit-icon");
      this.fullscreenStatusLabel = document.getElementById("fullscreen-status-label");

      // Sheet 내부 컨트롤
      this.themeButtons = Array.prototype.slice.call(document.querySelectorAll(".theme-btn"));
      this.timerButtons = Array.prototype.slice.call(document.querySelectorAll(".timer-btn"));
      this.windDirButtons = Array.prototype.slice.call(document.querySelectorAll(".wind-dir-btn"));

      this.snowAmountInput = document.getElementById("snow-amount");
      this.snowAmountValue = document.getElementById("snow-amount-value");
      this.windStrengthInput = document.getElementById("wind-strength");
      this.windStrengthValue = document.getElementById("wind-strength-value");
      this.snowAccumSpeedInput = document.getElementById("snow-accum-speed");
      this.snowAccumSpeedValue = document.getElementById("snow-accum-speed-value");
      this.windVolumeInput = document.getElementById("wind-volume");
      this.windVolumeValue = document.getElementById("wind-volume-value");
      this.fireVolumeInput = document.getElementById("fire-volume");
      this.fireVolumeValue = document.getElementById("fire-volume-value");

      this.toggleAccumulation = document.getElementById("toggle-accumulation");
      this.toggleUnlimitedSnow = document.getElementById("toggle-unlimited-snow");
      this.toggleClock = document.getElementById("toggle-clock");
      this.toggleMouse = document.getElementById("toggle-mouse");
      this.buildSnowmanBtn = document.getElementById("build-snowman-btn");
      this.clearSnowBtn = document.getElementById("clear-snow-btn");
    }

    /**
     * localStorage에서 사용자 설정 안전하게 불러오기
     */
    _loadSettings() {
      try {
        const raw = global.localStorage.getItem(STORAGE_KEY);
        if (!raw) return Object.assign({}, DEFAULT_SETTINGS);
        const parsed = JSON.parse(raw);
        return Object.assign({}, DEFAULT_SETTINGS, parsed);
      } catch (e) {
        return Object.assign({}, DEFAULT_SETTINGS);
      }
    }

    _saveSettings() {
      try {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
      } catch (e) {
        // 시크릿 모드 등 저장 불가 환경 무시
      }
    }

    /**
     * 슬라이더 진행도 채움 CSS 변수(--progress) 동기화
     */
    _syncSliderProgress(inputEl) {
      const min = Number(inputEl.min) || 0;
      const max = Number(inputEl.max) || 100;
      const val = Number(inputEl.value) || 0;
      const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
      inputEl.style.setProperty("--progress", pct.toFixed(1) + "%");
    }

    /**
     * 시스템 감소된 모션 선호 감지 연동
     */
    _bindReducedMotion() {
      if (typeof global.matchMedia !== "function") return;
      const mq = global.matchMedia("(prefers-reduced-motion: reduce)");
      this.snowEngine.setReducedMotion(mq.matches);

      const handleChange = (e) => {
        this.snowEngine.setReducedMotion(e.matches);
      };

      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", handleChange);
      } else if (typeof mq.addListener === "function") {
        mq.addListener(handleChange);
      }
    }

    /**
     * 저장된 설정을 UI와 각 엔진에 반영
     */
    _applyInitialSettings() {
      this.setTheme(this.settings.theme, false);

      this.snowAmountInput.value = String(this.settings.snowAmount);
      this.snowAmountValue.textContent = String(this.settings.snowAmount);
      this._syncSliderProgress(this.snowAmountInput);
      this.snowEngine.setSnowAmount(this.settings.snowAmount);

      this.windStrengthInput.value = String(this.settings.windStrength);
      this.windStrengthValue.textContent = String(this.settings.windStrength);
      this._syncSliderProgress(this.windStrengthInput);
      this.snowEngine.setWindStrength(this.settings.windStrength);

      const accumSpeed = Number(this.settings.accumulationSpeed) || 100;
      this.snowAccumSpeedInput.value = String(accumSpeed);
      this.snowAccumSpeedValue.textContent = (accumSpeed / 100).toFixed(1) + "x";
      this._syncSliderProgress(this.snowAccumSpeedInput);
      this.snowEngine.setAccumulationSpeed(accumSpeed / 100);

      this.setWindDirection(this.settings.windDirection, false);

      this.windVolumeInput.value = String(this.settings.windVolume);
      this.windVolumeValue.textContent = this.settings.windVolume + "%";
      this._syncSliderProgress(this.windVolumeInput);
      this.audioEngine.setWindVolume(this.settings.windVolume / 100);

      this.fireVolumeInput.value = String(this.settings.fireVolume);
      this.fireVolumeValue.textContent = this.settings.fireVolume + "%";
      this._syncSliderProgress(this.fireVolumeInput);
      this.audioEngine.setFireVolume(this.settings.fireVolume / 100);

      this.toggleAccumulation.checked = Boolean(this.settings.accumulation);
      this.toggleAccumulation.setAttribute("aria-checked", String(this.toggleAccumulation.checked));
      this.snowEngine.setAccumulationEnabled(this.settings.accumulation);

      this.toggleUnlimitedSnow.checked = Boolean(this.settings.unlimitedSnow);
      this.toggleUnlimitedSnow.setAttribute("aria-checked", String(this.toggleUnlimitedSnow.checked));
      this.snowEngine.setUnlimitedAccumulation(this.settings.unlimitedSnow);

      this.toggleClock.checked = Boolean(this.settings.showClock);
      this.toggleClock.setAttribute("aria-checked", String(this.toggleClock.checked));
      this._updateClockVisibility();

      this.toggleMouse.checked = Boolean(this.settings.mouseInteractive);
      this.toggleMouse.setAttribute("aria-checked", String(this.toggleMouse.checked));
      this.snowEngine.setMouseInteractive(this.settings.mouseInteractive);

      this._updateSoundUI(false);
      this.setPaused(false);
      this._syncFullscreenIcon();
      // 첫 진입 시 중앙 리퀴드 글래스 제어 콘솔을 잠시 보여준 뒤 자동 숨김
      this.showUI();
    }

    /**
     * 이벤트 리스너 바인딩
     */
    _bindEvents() {
      // 우클릭 시 눈싸움 던지기(컨텍스트 메뉴 차단)
      this.canvas.addEventListener("contextmenu", (e) => {
        if (this.settings.mouseInteractive && !this.settingsOpen) {
          e.preventDefault();
        }
      });

      // 캔버스 위 좌클릭(굴리기/연타 부수기/조준 투척) 및 우클릭(눈싸움) 처리
      this.canvas.addEventListener("pointerdown", (e) => {
        if (this.settingsOpen) return;

        if (e.button === 2) {
          this._dismissHint();
          this.snowEngine.updatePointer(e.clientX, e.clientY, true);
          this.snowEngine.throwSnowballAt(e.clientX, e.clientY);
          return;
        }

        if (e.button !== undefined && e.button !== 0) return;
        this.snowEngine.updatePointer(e.clientX, e.clientY, true);
        if (this.snowEngine.startScoop(e.clientX, e.clientY)) {
          this.isScooping = true;
        } else if (this.snowEngine.consumeClickSuppressed()) {
          this.suppressNextCanvasClick = true;
        }
      });

      global.addEventListener("pointermove", (e) => {
        if (e.pointerType === "mouse" || this.isScooping) {
          this.snowEngine.updatePointer(e.clientX, e.clientY, true);
        }
        if (this.isScooping) {
          this.snowEngine.moveScoop(e.clientX, e.clientY);
        }
        this.showUI();
      });

      const finishScoop = () => {
        if (!this.isScooping) return;
        this.snowEngine.releaseScoop();
        if (this.snowEngine.consumeClickSuppressed()) {
          this.suppressNextCanvasClick = true;
        }
        this.isScooping = false;
      };
      global.addEventListener("pointerup", finishScoop);
      global.addEventListener("pointercancel", finishScoop);

      global.addEventListener("pointerleave", () => {
        finishScoop();
        this.snowEngine.updatePointer(-9999, -9999, false);
      });

      // 도크 및 설정 Sheet 위에 포인터가 있으면 자동 숨김 보류
      const enterUI = () => {
        this.pointerOverUI = true;
        this._clearHideTimer();
      };
      const leaveUI = () => {
        this.pointerOverUI = false;
        this._scheduleAutoHide();
      };
      this.controlBar.addEventListener("pointerenter", enterUI);
      this.controlBar.addEventListener("pointerleave", leaveUI);
      this.settingsPanel.addEventListener("pointerenter", enterUI);
      this.settingsPanel.addEventListener("pointerleave", leaveUI);

      // 리퀴드 글래스 표면의 포인터 추적 스페큘러 광택(--mx, --my) 갱신
      this._bindGlassHighlight(this.controlBar);
      this._bindGlassHighlight(this.settingsPanel);

      // 캔버스 빈 영역 클릭/터치 시 눈 건드리기 또는 Sheet 닫기 / UI 토글
      this.canvas.addEventListener("click", (e) => {
        this._dismissHint();
        if (this.suppressNextCanvasClick || this.snowEngine.consumeClickSuppressed()) {
          this.suppressNextCanvasClick = false;
          return;
        }
        if (this.settingsOpen) {
          this.setSettingsOpen(false);
          return;
        }
        if (e && typeof e.clientX === "number" && typeof e.clientY === "number") {
          const poked = this.snowEngine.pokeSnow(e.clientX, e.clientY);
          if (poked) {
            return;
          }
        }
        if (this.uiVisible) {
          this.hideUI();
        } else {
          this.showUI();
        }
      });

      // 터치 드래그 시 눈송이 미세 반응
      this.canvas.addEventListener(
        "touchmove",
        (e) => {
          if (e.touches && e.touches.length > 0) {
            const t = e.touches[0];
            this.snowEngine.updatePointer(t.clientX, t.clientY, true);
          }
        },
        { passive: true }
      );

      this.audioHint.addEventListener("click", () => {
        this._dismissHint();
        this.showUI();
      });

      // 좌측 하단 도크 버튼
      this.themeCycleBtn.addEventListener("click", () => this.cycleTheme());
      this.soundToggleBtn.addEventListener("click", () => this.toggleSound());
      this.pauseBtn.addEventListener("click", () => this.togglePause());
      this.settingsToggleBtn.addEventListener("click", () => this.setSettingsOpen(!this.settingsOpen));
      this.settingsCloseBtn.addEventListener("click", () => this.setSettingsOpen(false, true));
      this.fullscreenBtn.addEventListener("click", () => this.toggleFullscreen());

      // 테마 선택 ToggleGroup
      this.themeButtons.forEach((btn) => {
        btn.addEventListener("click", () => {
          const themeId = btn.getAttribute("data-theme");
          this.setTheme(themeId, true);
        });
      });

      // 슬라이더 입력
      this.snowAmountInput.addEventListener("input", () => {
        const val = Number(this.snowAmountInput.value);
        this.settings.snowAmount = val;
        this.snowAmountValue.textContent = String(val);
        this._syncSliderProgress(this.snowAmountInput);
        this.snowEngine.setSnowAmount(val);
        this._saveSettings();
      });

      this.windStrengthInput.addEventListener("input", () => {
        const val = Number(this.windStrengthInput.value);
        this.settings.windStrength = val;
        this.windStrengthValue.textContent = String(val);
        this._syncSliderProgress(this.windStrengthInput);
        this.snowEngine.setWindStrength(val);
        this._saveSettings();
      });

      this.snowAccumSpeedInput.addEventListener("input", () => {
        const val = Number(this.snowAccumSpeedInput.value);
        this.settings.accumulationSpeed = val;
        this.snowAccumSpeedValue.textContent = (val / 100).toFixed(1) + "x";
        this._syncSliderProgress(this.snowAccumSpeedInput);
        this.snowEngine.setAccumulationSpeed(val / 100);
        this._saveSettings();
      });

      this.windDirButtons.forEach((btn) => {
        btn.addEventListener("click", () => {
          const dir = btn.getAttribute("data-wind-dir");
          this.setWindDirection(dir, true);
        });
      });

      this.windVolumeInput.addEventListener("input", () => {
        const val = Number(this.windVolumeInput.value);
        this.settings.windVolume = val;
        this.windVolumeValue.textContent = val + "%";
        this._syncSliderProgress(this.windVolumeInput);
        this.audioEngine.setWindVolume(val / 100);
        this._saveSettings();
      });

      this.fireVolumeInput.addEventListener("input", () => {
        const val = Number(this.fireVolumeInput.value);
        this.settings.fireVolume = val;
        this.fireVolumeValue.textContent = val + "%";
        this._syncSliderProgress(this.fireVolumeInput);
        this.audioEngine.setFireVolume(val / 100);
        this._saveSettings();
      });

      // Switch 체크박스
      this.toggleAccumulation.addEventListener("change", () => {
        this.settings.accumulation = this.toggleAccumulation.checked;
        this.toggleAccumulation.setAttribute("aria-checked", String(this.settings.accumulation));
        this.snowEngine.setAccumulationEnabled(this.settings.accumulation);
        this._saveSettings();
      });

      this.toggleUnlimitedSnow.addEventListener("change", () => {
        this.settings.unlimitedSnow = this.toggleUnlimitedSnow.checked;
        this.toggleUnlimitedSnow.setAttribute("aria-checked", String(this.settings.unlimitedSnow));
        this.snowEngine.setUnlimitedAccumulation(this.settings.unlimitedSnow);
        this._saveSettings();
      });

      this.toggleClock.addEventListener("change", () => {
        this.settings.showClock = this.toggleClock.checked;
        this.toggleClock.setAttribute("aria-checked", String(this.settings.showClock));
        this._updateClockVisibility();
        this._saveSettings();
      });

      this.toggleMouse.addEventListener("change", () => {
        this.settings.mouseInteractive = this.toggleMouse.checked;
        this.toggleMouse.setAttribute("aria-checked", String(this.settings.mouseInteractive));
        this.snowEngine.setMouseInteractive(this.settings.mouseInteractive);
        this._saveSettings();
      });

      this.buildSnowmanBtn.addEventListener("click", () => {
        this.snowEngine.buildSnowman();
      });

      this.clearSnowBtn.addEventListener("click", () => {
        this.snowEngine.clearAccumulation();
      });

      // 수면 타이머 ToggleGroup
      this.timerButtons.forEach((btn) => {
        btn.addEventListener("click", () => {
          const minutes = Number(btn.getAttribute("data-minutes")) || 0;
          this.setSleepTimer(minutes);
        });
      });

      this.sleepWakeBtn.addEventListener("click", () => {
        this._wakeFromSleep();
      });

      // 전체화면 상태 동기화
      document.addEventListener("fullscreenchange", () => this._syncFullscreenIcon());
      document.addEventListener("webkitfullscreenchange", () => this._syncFullscreenIcon());

      // 키보드 단축키
      global.addEventListener("keydown", (e) => {
        if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) {
          if (e.key === "Escape" && this.settingsOpen) {
            this.setSettingsOpen(false, true);
          }
          return;
        }

        const key = e.key.toLowerCase();
        if (e.code === "Space") {
          e.preventDefault();
          this.togglePause();
          this.showUI();
        } else if (key === "f") {
          this.toggleFullscreen();
        } else if (key === "m") {
          this.toggleSound();
          this.showUI();
        } else if (key === "c") {
          this.settings.showClock = !this.settings.showClock;
          this.toggleClock.checked = this.settings.showClock;
          this.toggleClock.setAttribute("aria-checked", String(this.settings.showClock));
          this._updateClockVisibility();
          this._saveSettings();
        } else if (key === "h") {
          if (this.uiVisible) {
            this.setSettingsOpen(false);
            this.hideUI();
          } else {
            this.showUI();
          }
        } else if (key === "1") {
          this.setTheme("streetlight", true);
          this.showUI();
        } else if (key === "2") {
          this.setTheme("window", true);
          this.showUI();
        } else if (key === "3") {
          this.setTheme("forest", true);
          this.showUI();
        } else if (key === "4") {
          this.setTheme("minimal", true);
          this.showUI();
        } else if (e.key === "Escape" && this.settingsOpen) {
          this.setSettingsOpen(false, true);
        }
      });
    }

    /**
     * 유리 표면 위 마우스 위치에 따라 동적 스페큘러 하이라이트 좌표 갱신
     */
    _bindGlassHighlight(element) {
      if (!element) return;
      element.addEventListener("pointermove", (e) => {
        const rect = element.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        const xPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
        const yPct = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
        element.style.setProperty("--mx", xPct.toFixed(1) + "%");
        element.style.setProperty("--my", yPct.toFixed(1) + "%");
      });
    }

    /**
     * 자동 숨김 제어
     */
    showUI() {
      if (this.sleepEnded) return;
      this.uiVisible = true;
      this.uiContainer.classList.remove("ui-hidden");
      document.body.classList.remove("cursor-hidden");
      this._scheduleAutoHide();
    }

    hideUI() {
      if (this.settingsOpen || this.pointerOverUI) return;
      this.uiVisible = false;
      this.uiContainer.classList.add("ui-hidden");
      document.body.classList.add("cursor-hidden");
      this._clearHideTimer();
    }

    _scheduleAutoHide() {
      this._clearHideTimer();
      if (this.settingsOpen || this.pointerOverUI) return;
      this.hideTimerId = global.setTimeout(() => {
        this.hideUI();
      }, 3400);
    }

    _clearHideTimer() {
      if (this.hideTimerId !== null) {
        global.clearTimeout(this.hideTimerId);
        this.hideTimerId = null;
      }
    }

    _showHintBriefly() {
      this.hintTimerId = global.setTimeout(() => {
        this._dismissHint();
      }, 4500);
    }

    _dismissHint() {
      if (this.hintTimerId !== null) {
        global.clearTimeout(this.hintTimerId);
        this.hintTimerId = null;
      }
      this.audioHint.classList.add("hint-hidden");
    }

    /**
     * 환경 설정 Sheet 열기/닫기
     */
    setSettingsOpen(open, restoreFocus) {
      this.settingsOpen = Boolean(open);
      this.settingsPanel.hidden = !this.settingsOpen;
      this.settingsToggleBtn.classList.toggle("active", this.settingsOpen);
      this.settingsToggleBtn.setAttribute("aria-expanded", String(this.settingsOpen));

      if (this.settingsOpen) {
        this._dismissHint();
        this.showUI();
        this._clearHideTimer();
      } else {
        this.pointerOverUI = false;
        this._scheduleAutoHide();
        if (restoreFocus && this.settingsToggleBtn) {
          this.settingsToggleBtn.focus();
        }
      }
    }

    /**
     * 바람 방향 설정 (left | right)
     */
    setWindDirection(dir, shouldSave) {
      const normalized = dir === "left" ? "left" : "right";
      this.settings.windDirection = normalized;
      this.windDirButtons.forEach((btn) => {
        const selected = btn.getAttribute("data-wind-dir") === normalized;
        btn.classList.toggle("active", selected);
        btn.setAttribute("aria-checked", String(selected));
      });
      this.snowEngine.setWindDirection(normalized);
      if (shouldSave) {
        this._saveSettings();
      }
    }

    /**
     * 테마 변경 및 순환
     */
    setTheme(themeId, shouldSave) {
      const metaList = this.scenes.THEME_META;
      const found = metaList.find((m) => m.id === themeId) || metaList[0];
      this.settings.theme = found.id;
      this.currentThemeLabel.textContent = found.label;
      if (this.clockSceneNameEl) {
        this.clockSceneNameEl.textContent = found.label;
      }

      this.themeButtons.forEach((btn) => {
        const isSelected = btn.getAttribute("data-theme") === found.id;
        btn.classList.toggle("active", isSelected);
        btn.setAttribute("aria-checked", String(isSelected));
      });

      if (this.onThemeChange) {
        this.onThemeChange(found.id);
      }
      if (this.audioEngine && typeof this.audioEngine.setTheme === "function") {
        this.audioEngine.setTheme(found.id);
      }
      if (shouldSave) {
        this._saveSettings();
      }
    }

    cycleTheme() {
      const metaList = this.scenes.THEME_META;
      const currentIdx = metaList.findIndex((m) => m.id === this.settings.theme);
      const next = metaList[(currentIdx + 1) % metaList.length];
      this.setTheme(next.id, true);
    }

    getTheme() {
      return this.settings.theme;
    }

    /**
     * 사운드 토글
     */
    async toggleSound() {
      this._dismissHint();
      const isPlaying = await this.audioEngine.toggleMute();
      this._updateSoundUI(isPlaying);
    }

    _updateSoundUI(isPlaying) {
      this.soundIconOff.hidden = isPlaying;
      this.soundIconOn.hidden = !isPlaying;
      this.soundToggleBtn.classList.toggle("is-on", isPlaying);
      this.soundToggleBtn.setAttribute("aria-pressed", String(isPlaying));
      this.soundStatusLabel.textContent = isPlaying ? "소리 켜짐" : "소리 꺼짐";
    }

    /**
     * 일시정지 토글
     */
    togglePause() {
      this.setPaused(!this.paused);
    }

    setPaused(nextPaused) {
      this.paused = Boolean(nextPaused);
      const isPlaying = !this.paused;
      this.pauseIcon.hidden = this.paused;
      this.playIcon.hidden = !this.paused;
      this.pauseBtn.classList.toggle("is-on", isPlaying);
      this.pauseBtn.setAttribute("aria-pressed", String(isPlaying));
      if (this.pauseStatusLabel) {
        this.pauseStatusLabel.textContent = isPlaying ? "재생 중" : "일시정지";
      }
      if (this.onPauseChange) {
        this.onPauseChange(this.paused);
      }
    }

    /**
     * 전체화면 토글 (브라우저별 접두사 및 미지원 환경 안전 처리)
     */
    toggleFullscreen() {
      const doc = document;
      const root = document.documentElement;
      const isFs = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);

      try {
        if (!isFs) {
          if (root.requestFullscreen) {
            root.requestFullscreen().catch(function () {});
          } else if (root.webkitRequestFullscreen) {
            root.webkitRequestFullscreen();
          }
        } else {
          if (doc.exitFullscreen) {
            doc.exitFullscreen().catch(function () {});
          } else if (doc.webkitExitFullscreen) {
            doc.webkitExitFullscreen();
          }
        }
      } catch (e) {
        // 일부 모바일 브라우저 미지원 시 조용히 무시
      }
    }

    _syncFullscreenIcon() {
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      this.fsEnterIcon.hidden = isFs;
      this.fsExitIcon.hidden = !isFs;
      this.fullscreenBtn.classList.toggle("is-on", isFs);
      this.fullscreenBtn.setAttribute("aria-pressed", String(isFs));
      if (this.fullscreenStatusLabel) {
        this.fullscreenStatusLabel.textContent = isFs ? "전체화면 중" : "전체화면";
      }
    }

    /**
     * 미니멀 시계 업데이트
     */
    _updateClockVisibility() {
      this.clockEl.classList.toggle("clock-hidden", !this.settings.showClock);
    }

    _startClock() {
      const days = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];
      const update = () => {
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, "0");
        const mm = String(now.getMinutes()).padStart(2, "0");
        const month = now.getMonth() + 1;
        const date = now.getDate();
        const dayName = days[now.getDay()];

        this.clockTimeEl.textContent = hh + ":" + mm;
        this.clockDateEl.textContent = month + "월 " + date + "일 " + dayName;
      };

      update();
      global.setInterval(update, 1000);
    }

    /**
     * 수면 타이머 설정 및 페이드아웃 처리
     */
    setSleepTimer(minutes) {
      if (this.sleepIntervalId !== null) {
        global.clearInterval(this.sleepIntervalId);
        this.sleepIntervalId = null;
      }

      this.sleepEnded = false;
      this.sleepOverlay.classList.remove("sleep-ended");
      this.sleepOverlay.style.backgroundColor = "rgba(2, 4, 9, 0)";
      this.audioEngine.setFadeMultiplier(1);

      this.timerButtons.forEach((btn) => {
        const isSelected = Number(btn.getAttribute("data-minutes")) === minutes;
        btn.classList.toggle("active", isSelected);
        btn.setAttribute("aria-checked", String(isSelected));
      });

      if (!minutes || minutes <= 0) {
        this.sleepTotalSeconds = 0;
        this.sleepRemainingSeconds = 0;
        this.timerRemainingEl.hidden = true;
        return;
      }

      this.sleepTotalSeconds = minutes * 60;
      this.sleepRemainingSeconds = this.sleepTotalSeconds;
      this._renderRemainingTime();
      this.timerRemainingEl.hidden = false;

      this.sleepIntervalId = global.setInterval(() => {
        this.sleepRemainingSeconds = Math.max(0, this.sleepRemainingSeconds - 1);
        this._renderRemainingTime();

        const fadeWindow = 30;
        if (this.sleepRemainingSeconds <= fadeWindow && this.sleepRemainingSeconds > 0) {
          const ratio = this.sleepRemainingSeconds / fadeWindow;
          const darkness = (1 - ratio) * 0.94;
          this.sleepOverlay.style.backgroundColor = "rgba(2, 4, 9, " + darkness.toFixed(3) + ")";
          this.audioEngine.setFadeMultiplier(ratio);
        }

        if (this.sleepRemainingSeconds <= 0) {
          this._finishSleepTimer();
        }
      }, 1000);
    }

    _renderRemainingTime() {
      const m = Math.floor(this.sleepRemainingSeconds / 60);
      const s = this.sleepRemainingSeconds % 60;
      this.timerRemainingEl.textContent =
        "남은 시간 " + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
    }

    _finishSleepTimer() {
      if (this.sleepIntervalId !== null) {
        global.clearInterval(this.sleepIntervalId);
        this.sleepIntervalId = null;
      }
      this.sleepEnded = true;
      this.setSettingsOpen(false);
      this.hideUI();
      this.setPaused(true);
      this.audioEngine.setMuted(true);
      this._updateSoundUI(false);

      this.timerRemainingEl.hidden = true;
      this.timerButtons.forEach((btn) => {
        const isOff = Number(btn.getAttribute("data-minutes")) === 0;
        btn.classList.toggle("active", isOff);
        btn.setAttribute("aria-checked", String(isOff));
      });

      this.sleepOverlay.classList.add("sleep-ended");
      this.sleepOverlay.setAttribute("aria-hidden", "false");
    }

    _wakeFromSleep() {
      this.sleepEnded = false;
      this.sleepOverlay.classList.remove("sleep-ended");
      this.sleepOverlay.setAttribute("aria-hidden", "true");
      this.sleepOverlay.style.backgroundColor = "rgba(2, 4, 9, 0)";
      this.audioEngine.setFadeMultiplier(1);
      this.setPaused(false);
      this.showUI();
    }
  }

  SnowGaze.UIController = UIController;
})(window);
