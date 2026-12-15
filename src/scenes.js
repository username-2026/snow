(function (global) {
  "use strict";

  const SnowGaze = (global.SnowGaze = global.SnowGaze || {});

  /**
   * 지원하는 4가지 눈멍 배경 테마 메타 정보
   */
  const THEME_META = [
    { id: "streetlight", label: "밤의 가로등", description: "따뜻한 나트륨등 아래 눈발" },
    { id: "window", label: "겨울 창가", description: "성에 낀 창틀 너머 마을" },
    { id: "forest", label: "설산 숲", description: "달빛 침엽수와 오두막 연기" },
    { id: "minimal", label: "미니멀 다크", description: "깊은 밤 오직 눈송이만" }
  ];

  // 테마별 배경 이미지 경로 매핑
  const THEME_IMAGE_SRC = {
    streetlight: "./밤의가로등.png",
    window: "./창문.png",
    forest: "./설산숲.png"
  };

  // 이미지 프리로드 캐시
  const imageAssets = {};
  let onImageLoadCallback = null;

  // 폴백 절차적 배경용 정적 캐시
  const sceneCache = {
    width: 0,
    height: 0,
    stars: []
  };

  function createSeededRandom(seed) {
    let state = seed >>> 0;
    return function () {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  /**
   * 이미지가 object-fit: cover 방식으로 뷰포트를 채울 때의 좌표 변환 정보 계산
   */
  function getCoverTransform(imgW, imgH, viewW, viewH) {
    if (imgW <= 0 || imgH <= 0 || viewW <= 0 || viewH <= 0) {
      return { scale: 1, drawW: viewW, drawH: viewH, offsetX: 0, offsetY: 0 };
    }
    const scale = Math.max(viewW / imgW, viewH / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const offsetX = (viewW - drawW) * 0.5;
    const offsetY = (viewH - drawH) * 0.5;
    return { scale: scale, drawW: drawW, drawH: drawH, offsetX: offsetX, offsetY: offsetY };
  }

  /**
   * 3종 테마 배경 이미지 프리로드
   */
  function _preloadImages() {
    if (typeof global.Image !== "function") return;

    Object.keys(THEME_IMAGE_SRC).forEach(function (themeId) {
      const img = new global.Image();
      const entry = {
        img: img,
        loaded: false,
        failed: false
      };
      imageAssets[themeId] = entry;

      img.onload = function () {
        entry.loaded = true;
        if (onImageLoadCallback) {
          onImageLoadCallback(themeId);
        }
      };

      img.onerror = function () {
        entry.failed = true;
      };

      img.src = THEME_IMAGE_SRC[themeId];
    });
  }

  function _hasLoadedImage(themeId) {
    const entry = imageAssets[themeId];
    return Boolean(entry && entry.loaded && entry.img && entry.img.naturalWidth > 0);
  }

  function setOnImageLoad(callback) {
    onImageLoadCallback = typeof callback === "function" ? callback : null;
  }

  /**
   * 화면 크기에 맞게 폴백용 별빛 캐시 준비
   */
  function resize(width, height) {
    if (width <= 0 || height <= 0) return;
    sceneCache.width = width;
    sceneCache.height = height;

    const rand = createSeededRandom(20261215);
    const starCount = Math.min(100, Math.max(36, Math.floor((width * height) / 18000)));
    sceneCache.stars = [];
    for (let i = 0; i < starCount; i++) {
      sceneCache.stars.push({
        x: rand() * width,
        y: rand() * height * 0.62,
        r: 0.55 + rand() * 1.25,
        alpha: 0.16 + rand() * 0.52,
        twinkleSpeed: 0.5 + rand() * 1.6,
        twinklePhase: rand() * Math.PI * 2
      });
    }
  }

  function drawStars(ctx, time, opacityMultiplier) {
    const stars = sceneCache.stars;
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const twinkle = 0.65 + 0.35 * Math.sin(time * s.twinkleSpeed + s.twinklePhase);
      ctx.fillStyle = "rgba(222, 236, 255, " + (s.alpha * twinkle * opacityMultiplier).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * 이미지 기반 가로등 빛 영역 또는 폴백 빛 영역 반환
   */
  function getLightZone(width, height, themeId) {
    if (themeId !== "streetlight") return null;

    if (_hasLoadedImage("streetlight")) {
      const img = imageAssets.streetlight.img;
      const tr = getCoverTransform(img.naturalWidth, img.naturalHeight, width, height);
      const lampX = tr.offsetX + 0.497 * tr.drawW;
      const lampY = tr.offsetY + 0.595 * tr.drawH;
      const radius = Math.min(tr.drawW, tr.drawH) * 0.24;
      return {
        x: lampX,
        y: lampY,
        radius: radius,
        coneBottomY: Math.min(height, tr.offsetY + 0.88 * tr.drawH)
      };
    }

    const isNarrow = width < 640;
    return {
      x: width * (isNarrow ? 0.77 : 0.74),
      y: height * (isNarrow ? 0.34 : 0.3),
      radius: Math.min(width, height) * (isNarrow ? 0.45 : 0.4),
      coneBottomY: height * 0.96
    };
  }

  function drawCoverImage(ctx, img, width, height) {
    const tr = getCoverTransform(img.naturalWidth, img.naturalHeight, width, height);
    ctx.drawImage(img, tr.offsetX, tr.offsetY, tr.drawW, tr.drawH);
  }

  function drawFallbackBackground(ctx, width, height, time, themeId) {
    const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
    if (themeId === "forest") {
      skyGrad.addColorStop(0, "#040913");
      skyGrad.addColorStop(0.55, "#0c1c30");
      skyGrad.addColorStop(1, "#183047");
    } else if (themeId === "window") {
      skyGrad.addColorStop(0, "#050913");
      skyGrad.addColorStop(0.6, "#0e192d");
      skyGrad.addColorStop(1, "#16253e");
    } else {
      skyGrad.addColorStop(0, "#04070e");
      skyGrad.addColorStop(0.55, "#0b1528");
      skyGrad.addColorStop(1, "#15233b");
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, height);
    drawStars(ctx, time, 0.6);
  }

  function drawMinimalBackground(ctx, width, height) {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, "#020408");
    grad.addColorStop(0.55, "#050912");
    grad.addColorStop(1, "#080f1d");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  /**
   * 배경 렌더링 (사용자 이미지 우선, 미니멀 다크는 순수 그라데이션)
   */
  function drawBackground(ctx, width, height, time, themeId) {
    if (sceneCache.width !== width || sceneCache.height !== height) {
      resize(width, height);
    }

    if (themeId === "minimal") {
      drawMinimalBackground(ctx, width, height);
      return;
    }

    if (_hasLoadedImage(themeId)) {
      drawCoverImage(ctx, imageAssets[themeId].img, width, height);

      if (themeId === "streetlight") {
        const light = getLightZone(width, height, "streetlight");
        if (light) {
          const pulse = 0.06 + 0.04 * Math.sin(time * 2.2) * Math.cos(time * 1.1);
          const glow = ctx.createRadialGradient(light.x, light.y, 4, light.x, light.y, light.radius);
          glow.addColorStop(0, "rgba(255, 214, 145, " + (pulse * 1.8).toFixed(3) + ")");
          glow.addColorStop(0.5, "rgba(246, 175, 86, " + pulse.toFixed(3) + ")");
          glow.addColorStop(1, "rgba(240, 155, 70, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(light.x, light.y, light.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      return;
    }

    drawFallbackBackground(ctx, width, height, time, themeId);
  }

  function drawMidground() {}

  function drawForeground() {}

  function getGroundOffset() {
    return 0;
  }

  _preloadImages();

  SnowGaze.Scenes = {
    THEME_META: THEME_META,
    resize: resize,
    drawBackground: drawBackground,
    drawMidground: drawMidground,
    drawForeground: drawForeground,
    getLightZone: getLightZone,
    getGroundOffset: getGroundOffset,
    getCoverTransform: getCoverTransform,
    setOnImageLoad: setOnImageLoad
  };
})(window);
