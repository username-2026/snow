(function (global) {
  "use strict";

  const SnowGaze = (global.SnowGaze = global.SnowGaze || {});

  /**
   * SnowGaze(눈멍) 메인 진입점: 캔버스, 물리/장면/오디오/UI 모듈 통합 및 루프 제어
   */
  function initApp() {
    const canvas = document.getElementById("snow-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const scenes = SnowGaze.Scenes;
    const snowEngine = new SnowGaze.SnowEngine();
    const audioEngine = new SnowGaze.AudioEngine();

    snowEngine.setSfxHandler(function (type, opts) {
      audioEngine.playSnowSfx(type, opts);
    });

    let logicalWidth = 0;
    let logicalHeight = 0;
    let isPaused = false;
    let currentTheme = "streetlight";
    let lastTimestamp = performance.now();
    let elapsedSeconds = 0;

    /**
     * 렌더링 파이프라인 (배경 이미지/그라데이션 → 원경 눈송이 → 중경 → 근경 눈송이 → 최하단 적설 → 전경)
     */
    function renderFrame(timeSec) {
      if (logicalWidth <= 0 || logicalHeight <= 0) return;

      const lightZone = scenes.getLightZone(logicalWidth, logicalHeight, currentTheme);

      scenes.drawBackground(ctx, logicalWidth, logicalHeight, timeSec, currentTheme);
      snowEngine.drawFlakes(ctx, lightZone, "back");
      scenes.drawMidground(ctx, logicalWidth, logicalHeight, timeSec, currentTheme);
      snowEngine.drawFlakes(ctx, lightZone, "front");
      snowEngine.drawAccumulation(ctx, currentTheme);
      snowEngine.drawSnowObjects(ctx, timeSec, lightZone);
      scenes.drawForeground(ctx, logicalWidth, logicalHeight, timeSec, currentTheme);
    }

    const ui = new SnowGaze.UIController({
      snowEngine: snowEngine,
      audioEngine: audioEngine,
      scenes: scenes,
      onPauseChange: function (paused) {
        isPaused = paused;
      },
      onThemeChange: function (themeId) {
        currentTheme = themeId;
        renderFrame(elapsedSeconds);
      }
    });

    currentTheme = ui.getTheme();

    // 배경 이미지가 비동기로 로드 완료되면 즉시 한 프레임 갱신
    scenes.setOnImageLoad(function () {
      renderFrame(elapsedSeconds);
    });

    /**
     * 디바이스 픽셀 비율(DPR 최대 2)을 반영한 선명한 캔버스 리사이즈
     * 적설 높이맵은 정규화 비율로 유지되어 창 비율이 바뀌어도 동적으로 재매핑된다.
     */
    function handleResize() {
      const rect = canvas.getBoundingClientRect();
      logicalWidth = Math.max(1, Math.floor((rect && rect.width) || global.innerWidth || 1280));
      logicalHeight = Math.max(1, Math.floor((rect && rect.height) || global.innerHeight || 720));

      const dpr = Math.min(2, global.devicePixelRatio || 1);
      canvas.width = Math.floor(logicalWidth * dpr);
      canvas.height = Math.floor(logicalHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      scenes.resize(logicalWidth, logicalHeight);
      snowEngine.resize(logicalWidth, logicalHeight);
      renderFrame(elapsedSeconds);
    }

    /**
     * 메인 애니메이션 루프
     */
    function tick(now) {
      global.requestAnimationFrame(tick);

      if (document.visibilityState === "hidden") {
        lastTimestamp = now;
        return;
      }

      const rawDt = (now - lastTimestamp) / 1000;
      lastTimestamp = now;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      if (!isPaused) {
        elapsedSeconds += dt;
        snowEngine.update(dt, elapsedSeconds);
        audioEngine.setWindIntensity(snowEngine.getCurrentWindFactor());
      }

      renderFrame(elapsedSeconds);
    }

    if (typeof global.ResizeObserver === "function") {
      const ro = new global.ResizeObserver(handleResize);
      ro.observe(document.body);
    }
    global.addEventListener("resize", handleResize);

    handleResize();
    global.requestAnimationFrame(tick);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }
})(window);
