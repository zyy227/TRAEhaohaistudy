/* ============================================================
 * 阶段7 · 星尘鲸欢迎层（重写版）
 * 变化：剪影重画（背鳍/水平尾鳍/头大腰细）、内部采样 importance lighting、
 *       5 桶分批渲染（4 alpha 桶 + highlight sprite）、背景星尘、
 *       新锚点（宽占屏 70% / 垂直中心 54%）、canvas 文字
 * 不变：鼠标力场、按住聚团、弹簧回位、手势识别、fps 守卫、skip/replay
 * ============================================================ */
(function () {
  'use strict';

  var SKIP_KEY = 'haoai_welcome_skip';

  var replayLink = document.getElementById('replay-welcome');
  if (replayLink) {
    replayLink.addEventListener('click', function () {
      try { localStorage.removeItem(SKIP_KEY); } catch (e) {}
      location.reload();
    });
  }

  var layer = document.getElementById('welcome-layer');
  if (!layer) return;
  try { if (localStorage.getItem(SKIP_KEY) === '1') return; } catch (e) {}
  layer.hidden = false;

  var canvas = document.getElementById('welcome-canvas');
  var skipBtn = document.getElementById('welcome-skip');
  var gestureBtn = document.getElementById('welcome-gesture');
  var gestureTip = document.getElementById('welcome-gesture-tip');
  var ctx = canvas.getContext('2d');

  var W = 0, H = 0, DPR = 1;
  var destroyed = false;
  var raf = 0, running = false, lastNow = 0;

  var isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || window.innerWidth < 768;
  if (isMobile && gestureBtn) gestureBtn.style.display = 'none';

  /* ------------------------------------------------------------
   * 1. 剪影 — 素材 PNG 采样（assets/whale_silhouette.png）
   *    真实内容 bbox: x[52,1070] y[141,395]  W=1018 H=254  中心(561,268)
   *    H/W = 0.2495（严格按素材比例，不拉伸）
   *    targetW = 屏宽 × 0.70
   *    targetH = targetW × (254 / 1018)
   * ------------------------------------------------------------ */
  var WHALE_IMG_W = 1200, WHALE_IMG_H = 480;
  var SIL_BBOX = null;   // 素材真实 alpha>128 内容 bbox，运行时采样算出
  var SIL_NATIVE_W = 1018, SIL_NATIVE_H = 254;   // 先写死，采样后覆盖
  var SIL_CENTER = { x: 561, y: 268 };            // 素材内的形状中心
  var LIGHT_SIGMA = SIL_NATIVE_H / 3.0;          // ≈85，用于 importance lighting

  var whaleImageLoaded = false;
  var whaleImageError = false;
  var silhouettePoints = [];    // [{ nx, ny, u, v }] 全局缓存，一次性加载

  function loadWhaleSilhouette() {
    var img = new Image();
    img.onload = function () {
      whaleImageLoaded = true;
      sampleWhalePoints(img);
      // 继续启动：建粒子 + 动画 + 循环
      buildParticles();
      gatherStart = performance.now() + 150;
      gatherEnd = gatherStart + 2000;
      startLoop();
    };
    img.onerror = function () {
      console.error('[welcome] whale_silhouette.png 加载失败，退回椭圆兜底');
      whaleImageError = true;
      sampleWhalePoints(null);
      buildParticles();
      gatherStart = performance.now() + 150;
      gatherEnd = gatherStart + 2000;
      startLoop();
    };
    img.src = 'assets/whale_silhouette.png';
  }

  // 兜底：简单椭圆（图片加载失败时用）
  function fallbackPoints() {
    var pts = [];
    var cx = 561, cy = 268;
    var rx = 509, ry = 127;   // 素材 bbox 半宽半高
    for (var y = 0; y < WHALE_IMG_H; y += 2) {
      for (var x = 0; x < WHALE_IMG_W; x += 2) {
        var dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy < 1) {
          var nx = (x - 0) / WHALE_IMG_W;   // 简化归一化（兜底不求精确）
          var ny = (y - 0) / WHALE_IMG_H;
          pts.push({ nx: nx, ny: ny, u: x, v: y });
        }
      }
    }
    return pts;
  }

  function sampleWhalePoints(img) {
    silhouettePoints = [];

    if (img) {
      // 正常路径：画素材到离屏 canvas（不缩放，原尺寸 1200×480）
      var off = document.createElement('canvas');
      off.width = WHALE_IMG_W; off.height = WHALE_IMG_H;
      var g = off.getContext('2d');
      g.drawImage(img, 0, 0, WHALE_IMG_W, WHALE_IMG_H);

      var data = g.getImageData(0, 0, WHALE_IMG_W, WHALE_IMG_H).data;

      // 第一步：算真实 alpha>128 的内容 bbox
      var mnx = WHALE_IMG_W, mxx = -1, mny = WHALE_IMG_H, mxy = -1;
      for (var y = 0; y < WHALE_IMG_H; y++) {
        for (var x = 0; x < WHALE_IMG_W; x++) {
          if (data[(y * WHALE_IMG_W + x) * 4 + 3] > 128) {
            if (x < mnx) mnx = x; if (x > mxx) mxx = x;
            if (y < mny) mny = y; if (y > mxy) mxy = y;
          }
        }
      }
      var bbW = mxx - mnx, bbH = mxy - mny;
      SIL_BBOX = { mnx: mnx, mxx: mxx, mny: mny, mxy: mxy, w: bbW, h: bbH };
      SIL_NATIVE_W = bbW; SIL_NATIVE_H = bbH;
      SIL_CENTER = { x: ((mnx + mxx) / 2) | 0, y: ((mny + mxy) / 2) | 0 };
      LIGHT_SIGMA = bbH / 3.0;
      console.log('[welcome silhouette]', SIL_BBOX, SIL_CENTER);

      // 第二步：采集点（步长 1，保证密度），存归一化坐标 + 素材像素坐标
      for (var y = mny; y <= mxy; y += 1) {
        for (var x = mnx; x <= mxx; x += 1) {
          if (data[(y * WHALE_IMG_W + x) * 4 + 3] > 128) {
            var nx = (x - mnx) / bbW;   // 0~1（相对内容 bbox 的水平位置）
            var ny = (y - mny) / bbH;   // 0~1（相对内容 bbox 的垂直位置）
            silhouettePoints.push({ nx: nx, ny: ny, u: x, v: y });
          }
        }
      }
    } else {
      // 兜底
      silhouettePoints = fallbackPoints();
    }

    // 散列
    for (var i = silhouettePoints.length - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0;
      var t = silhouettePoints[i];
      silhouettePoints[i] = silhouettePoints[j];
      silhouettePoints[j] = t;
    }

    console.log('[welcome silhouettePoints count]', silhouettePoints.length);
  }

  /* ------------------------------------------------------------
   * 2. 视图变换（按素材比例 targetW = W*0.70, targetH = targetW * H/W_ratio）
   * ------------------------------------------------------------ */
  var view = { s: 1, cx: 0, cy: 0, targetW: 0, targetH: 0 };
  var gst = { ang: 0, scale: 1 };
  var particles = [];
  var bucketA = [], bucketB = [], bucketC = [], bucketD = [], bucketE = [], bucketF = [], bucketHL = [];

  var mode = 'gather';
  var gatherStart = 0, gatherEnd = 0;
  var bobY = 0;
  var cosA = 1, sinA = 0;

  function beginTargets() { cosA = Math.cos(gst.ang); sinA = Math.sin(gst.ang); }
  function targetX(p) {
    // 用归一化坐标 nx（0~1）映射到屏幕 targetW，中心对齐 W/2
    var dx = (p.nx - 0.5) * view.targetW * gst.scale;
    return view.cx + dx * cosA;
  }
  function targetY(p) {
    // 用归一化坐标 ny（0~1）映射到屏幕 targetH，中心对齐 H*0.54
    var dy = (p.ny - 0.5) * view.targetH * gst.scale;
    return view.cy + dy * cosA + bobY;
  }

  function targetCount() {
    var n = Math.round(W * H * 0.006);
    return Math.max(4000, Math.min(11000, n));
  }

  // 6 alpha 桶：0.25/0.35/0.45/0.55/0.65/0.8；对应颜色均匀分布
  var BUCKET_COLORS = [
    'rgb(130,165,190)',
    'rgb(148,182,207)',
    'rgb(165,198,220)',
    'rgb(182,212,232)',
    'rgb(195,222,240)',
    'rgb(207,227,245)'
  ];
  var BUCKET_ALPHA = [0.42, 0.52, 0.60, 0.68, 0.78, 0.92];

  function bucketIndex(alpha) {
    // 新 alpha 六档：0.42 / 0.52 / 0.60 / 0.68 / 0.78 / 0.92
    if (alpha < 0.47) return 0;
    if (alpha < 0.56) return 1;
    if (alpha < 0.64) return 2;
    if (alpha < 0.73) return 3;
    if (alpha < 0.85) return 4;
    return 5;
  }

  function buildParticles() {
    var pts = silhouettePoints;
    if (!pts || pts.length === 0) {
      console.warn('[welcome] silhouettePoints 空，跳过 buildParticles');
      return;
    }
    var n = Math.min(targetCount(), pts.length);
    particles = [];
    bucketA.length = bucketB.length = bucketC.length = bucketD.length = bucketE.length = bucketF.length = bucketHL.length = 0;

    for (var i = 0; i < n; i++) {
      var sp = pts[i];
      var u = sp.u, v = sp.v;
      // importance lighting：脊背（w=1）→0.92，腹部两侧（w→0）→0.42
      var dy = v - SIL_CENTER.y;
      var w = Math.exp(-dy * dy / (2 * LIGHT_SIGMA * LIGHT_SIGMA));
      var alpha = 0.42 + 0.50 * w;
      if (alpha > 0.92) alpha = 0.92;
      if (alpha < 0.42) alpha = 0.42;
      var isHL = Math.random() < 0.03;
      var size = 1.3 + Math.random() * 0.5;    // 1.3~1.8（原 1.0~1.4）

      var p = {
        nx: sp.nx, ny: sp.ny,
        u: u, v: v,
        x: Math.random() * W, y: Math.random() * H,
        vx: 0, vy: 0,
        sx: 0, sy: 0,
        size: size,
        alpha0: isHL ? 0.95 : alpha,
        isHL: isHL,
        bucketIdx: bucketIndex(alpha),
        delay: Math.random() * 200,
        dur: 1200 + Math.random() * 450,
        curAlpha: 0
      };
      particles.push(p);
    }
    for (var j = 0; j < particles.length; j++) {
      var p2 = particles[j];
      p2.sx = p2.x; p2.sy = p2.y;
      if (p2.isHL) bucketHL.push(p2);
      else if (p2.bucketIdx === 0) bucketA.push(p2);
      else if (p2.bucketIdx === 1) bucketB.push(p2);
      else if (p2.bucketIdx === 2) bucketC.push(p2);
      else if (p2.bucketIdx === 3) bucketD.push(p2);
      else if (p2.bucketIdx === 4) bucketE.push(p2);
      else bucketF.push(p2);
    }
  }

  var hlSprite = null;
  function buildHlSprite() {
    var s = 3;            // 3px 直径，只给 3% 高光点用
    var c = document.createElement('canvas');
    c.width = s; c.height = s;
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grd.addColorStop(0, 'rgba(240,248,255,1)');
    grd.addColorStop(0.5, 'rgba(207,227,245,0.7)');
    grd.addColorStop(1, 'rgba(207,227,245,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
    hlSprite = c;
  }

  /* ---------- 背景星尘 ---------- */
  var stardust = [];
  function buildStardust() {
    stardust.length = 0;
    var cnt = 500 + ((Math.random() * 100) | 0);
    for (var i = 0; i < cnt; i++) {
      stardust.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 0.8 + Math.random() * 1.2,
        a: 0.12 + Math.random() * 0.28,
        dx: (Math.random() - 0.5) * 0.1,
        dy: (Math.random() - 0.5) * 0.1,
        warm: Math.random() < 0.03
      });
    }
  }
  function updateStardust() {
    for (var i = 0; i < stardust.length; i++) {
      var s = stardust[i];
      s.x += s.dx; s.y += s.dy;
      if (s.x < -5) s.x = W + 5; else if (s.x > W + 5) s.x = -5;
      if (s.y < -5) s.y = H + 5; else if (s.y > H + 5) s.y = -5;
    }
  }
  function renderStardust() {
    for (var i = 0; i < stardust.length; i++) {
      var s = stardust[i];
      ctx.globalAlpha = s.a;
      ctx.fillStyle = s.warm ? '#f0e6d2' : '#cfe3f5';
      var half = s.r / 2;
      ctx.fillRect(s.x - half, s.y - half, s.r, s.r);
    }
    ctx.globalAlpha = 1;
  }

  /* ------------------------------------------------------------
   * 3. 尺寸 / 锚点 / 性能
   * ------------------------------------------------------------ */
  function applySize() {
    W = window.innerWidth; H = window.innerHeight;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * DPR; canvas.height = H * DPR;
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    // 用户指定：严格按素材比例，不拉伸
    view.targetW = W * 0.735;                                    // 原 0.70，加宽
    view.targetH = view.targetW * (SIL_NATIVE_H / SIL_NATIVE_W); // 254/1018 ≈ 0.2495
    view.cx = W / 2 + 30;                                        // 原 W/2，右移 30px
    view.cy = H * 0.54;
    // view.s 保留兼容，但 targetX/targetY 已改用 targetW/targetH
    console.log('[welcome applySize]', { W: W, H: H, targetW: view.targetW.toFixed(0), targetH: view.targetH.toFixed(0), cx: view.cx, cy: view.cy });
  }

  var fpsFrames = 0, fpsLast = 0, reduced = false, lowStreak = 0, gestureOnAt = 0;
  function fpsTick(now) {
    if (gesture.state === 'loading') { fpsFrames = 0; fpsLast = now; lowStreak = 0; return; }
    fpsFrames++;
    if (now - fpsLast >= 1000) {
      var fps = Math.round(fpsFrames * 1000 / (now - fpsLast));
      fpsFrames = 0; fpsLast = now;
      window.__haoaiWelcomeFps = fps;
      window.__haoaiWelcomeCount = particles.length;
      window.__haoaiWelcomeMouse = mouse;
      window.__haoaiWelcomePose = pose.mode;
      // 每秒更新一次粒子目标 bbox（直接读 targetX/targetY，不扫 canvas）
      var mnx=1e9,mxx=-1,mny=1e9,mxy=-1;
      [bucketA,bucketB,bucketC,bucketD,bucketE,bucketF,bucketHL].forEach(function(b){
        for (var i=0;i<b.length;i++){
          var tx=targetX(b[i]), ty=targetY(b[i]);
          if (tx<mnx) mnx=tx; if (tx>mxx) mxx=tx;
          if (ty<mny) mny=ty; if (ty>mxy) mxy=ty;
        }
      });
      window.__haoaiTargetBbox = {
        top: Math.round(mny), bot: Math.round(mxy),
        left: Math.round(mnx), right: Math.round(mxx),
        w: Math.round(mxx-mnx), h: Math.round(mxy-mny),
        cx: Math.round((mnx+mxx)/2), cy: Math.round((mny+mxy)/2)
      };
      if (fps < 35) lowStreak++; else lowStreak = 0;    // 阈值 45→35，软件渲染本来就低
      // 关闭 halving：用户明确说软件渲染 fps 低不该砍密度
      if (false && !reduced && lowStreak >= 3 && now > gatherEnd + 2000 && now - gestureOnAt > 3000) {
        function halve(b) { var out = []; for (var i = 0; i < b.length; i += 2) out.push(b[i]); return out; }
        bucketA = halve(bucketA); bucketB = halve(bucketB);
        bucketC = halve(bucketC); bucketD = halve(bucketD);
        bucketE = halve(bucketE); bucketF = halve(bucketF);
        bucketHL = halve(bucketHL);
        // 降档补偿：size ×1.25、alpha ×1.2，别越降越糊
        var all = [bucketA,bucketB,bucketC,bucketD,bucketE,bucketF,bucketHL];
        for (var k = 0; k < all.length; k++) {
          for (var m = 0; m < all[k].length; m++) {
            all[k][m].size = Math.min(2.5, all[k][m].size * 1.25);
            all[k][m].alpha0 = Math.min(0.99, all[k][m].alpha0 * 1.2);
          }
        }
        particles = [];
        all.forEach(function (b) {
          for (var i = 0; i < b.length; i++) particles.push(b[i]);
        });
        reduced = true;
      }
    }
  }

  /* ------------------------------------------------------------
   * 4. 鼠标 / 触屏
   * ------------------------------------------------------------ */
  var mouse = { x: 0, y: 0, active: false, pressed: false };
  function setMouse(x, y) { mouse.x = x; mouse.y = y; mouse.active = true; }
  canvas.addEventListener('mousemove', function (e) { setMouse(e.clientX, e.clientY); });
  canvas.addEventListener('mousedown', function (e) { setMouse(e.clientX, e.clientY); mouse.pressed = true; });
  canvas.addEventListener('mouseleave', function () { mouse.active = false; mouse.pressed = false; });
  window.addEventListener('mouseup', function () { mouse.pressed = false; });
  canvas.addEventListener('touchstart', function (e) { var t = e.touches[0]; if (t) setMouse(t.clientX, t.clientY); }, { passive: true });
  canvas.addEventListener('touchmove', function (e) { var t = e.touches[0]; if (t) setMouse(t.clientX, t.clientY); }, { passive: true });
  canvas.addEventListener('touchend', function () { mouse.active = false; });

  /* ------------------------------------------------------------
   * 5. 手势模式
   * ------------------------------------------------------------ */
  var MP_VER = '0.10.14';
  var MP_BASE = 'https://unpkg.com/@mediapipe/tasks-vision@' + MP_VER;
  var MODEL_URL = 'https://unpkg.com/ptmaker-vision-models@1.1.0/hand_landmarker.task';

  var gesture = { state: 'off', landmarker: null, video: null, stream: null };
  var lastVideoTime = -1, lastDetectTs = 0;
  var hands = [], handSmooth = [];
  var pose = { mode: null, x: 0, y: 0 };
  var two = { on: false, mid0: 0, d0: 1, a0: 0, s0: 1 };

  function showGestureTip(text, autoHideMs) {
    if (!gestureTip) return;
    gestureTip.textContent = text;
    gestureTip.hidden = false;
    if (autoHideMs) setTimeout(function () { if (!destroyed) gestureTip.hidden = true; }, autoHideMs);
  }
  function withTimeout(p, ms) {
    return Promise.race([p, new Promise(function (_, reject) { setTimeout(function () { reject(new Error('timeout ' + ms + 'ms')); }, ms); })]);
  }
  function loadVision() {
    return import(MP_BASE + '/vision_bundle.mjs').then(function (v) {
      return v.FilesetResolver.forVisionTasks(MP_BASE + '/wasm').then(function (fileset) {
        var opts = function (delegate) {
          return { baseOptions: { modelAssetPath: MODEL_URL, delegate: delegate }, runningMode: 'VIDEO', numHands: 2 };
        };
        return v.HandLandmarker.createFromOptions(fileset, opts('GPU'))
          .catch(function () { return v.HandLandmarker.createFromOptions(fileset, opts('CPU')); });
      });
    });
  }
  function openCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error('getUserMedia 不可用'));
    return navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false })
      .then(function (stream) {
        gesture.stream = stream;
        var video = document.createElement('video');
        video.playsInline = true; video.muted = true; video.srcObject = stream;
        return new Promise(function (resolve, reject) {
          video.onloadedmetadata = function () { video.play().then(function () { resolve(video); }).catch(reject); };
          video.onerror = function () { reject(new Error('video error')); };
        });
      });
  }
  function releaseCamera() {
    if (gesture.stream) { gesture.stream.getTracks().forEach(function (t) { t.stop(); }); gesture.stream = null; }
    gesture.video = null;
  }
  function startGesture() {
    if (gesture.state !== 'off') return;
    gesture.state = 'loading';
    gestureBtn.textContent = '加载中…';
    showGestureTip('正在加载手势模型（约 8MB，稍等）…');
    Promise.all([withTimeout(loadVision(), 10000), withTimeout(openCamera(), 10000)])
      .then(function (res) {
        if (destroyed) { releaseCamera(); return; }
        gesture.landmarker = res[0]; gesture.video = res[1];
        lastVideoTime = -1; gesture.state = 'on'; gestureOnAt = performance.now();
        gestureBtn.textContent = '关闭手势模式'; gestureTip.hidden = true;
      }).catch(function (err) {
        console.warn('[welcome] 手势模式不可用：', err);
        if (destroyed) return;
        releaseCamera(); gesture.state = 'off'; gestureBtn.textContent = '开启手势模式';
        showGestureTip('手势模式暂时不可用，用鼠标也能玩', 4000);
      });
  }
  function stopGesture() {
    releaseCamera();
    gesture.state = 'off'; pose.mode = null; hands.length = 0; handSmooth.length = 0; two.on = false;
    gestureBtn.textContent = '开启手势模式';
  }
  if (gestureBtn) gestureBtn.addEventListener('click', function () {
    if (gesture.state === 'on') stopGesture();
    else if (gesture.state === 'off') startGesture();
  });

  function d2(a, b) { var dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; }
  function countExtended(lm) {
    var ext = 0;
    var pairs = [[8, 6], [12, 10], [16, 14], [20, 18]];
    for (var i = 0; i < 4; i++) if (d2(lm[pairs[i][0]], lm[0]) > d2(lm[pairs[i][1]], lm[0]) * 1.18) ext++;
    if (d2(lm[4], lm[0]) > d2(lm[3], lm[0]) * 1.05) ext++;
    return ext;
  }
  function handleHands(arr) {
    hands.length = 0;
    if (arr) {
      for (var i = 0; i < arr.length; i++) {
        var lm = arr[i];
        var nx = (lm[0].x + lm[9].x) / 2, ny = (lm[0].y + lm[9].y) / 2;
        var h = { x: (1 - nx) * W, y: ny * H, ext: countExtended(lm) };
        var s = handSmooth[i] || (handSmooth[i] = { x: h.x, y: h.y });
        s.x += (h.x - s.x) * 0.45; s.y += (h.y - s.y) * 0.45;
        hands.push({ x: s.x, y: s.y, ext: h.ext });
      }
    }
    if (hands.length > 2) hands.length = 2;
  }
  function updatePose() {
    pose.mode = null; pose.x = 0; pose.y = 0;
    if (hands.length === 1) {
      var h = hands[0];
      if (h.ext >= 4) { pose.mode = 'open'; pose.x = h.x; pose.y = h.y; }
      else if (h.ext <= 1) pose.mode = 'fist';
    }
    if (hands.length === 2) {
      var midx = (hands[0].x + hands[1].x) / 2;
      var dxh = hands[0].x - hands[1].x, dyh = hands[0].y - hands[1].y;
      var d = Math.sqrt(dxh * dxh + dyh * dyh) || 1;
      if (!two.on) { two.on = true; two.mid0 = midx; two.d0 = d; two.a0 = gst.ang; two.s0 = gst.scale; }
      var ta = two.a0 + (midx - two.mid0) * 0.004;
      var ts = Math.max(0.5, Math.min(2.0, two.s0 * d / two.d0));
      gst.ang += (ta - gst.ang) * 0.15;
      gst.scale += (ts - gst.scale) * 0.15;
    } else two.on = false;
  }

  /* ------------------------------------------------------------
   * 6. 帧循环（分桶渲染 + 分批 fillRect）
   * ------------------------------------------------------------ */
  var IDLE_K = 0.02, DAMP = 0.885;
  var R_NEAR = 120, R_HOLD = 220;
  var F_NEAR = 0.09, F_HOLD = 0.38;

  function updateBucket(bkt, now, dtF) {
    var gatherEndLocal = gatherEnd;
    var Klocal = mouse.pressed ? IDLE_K * 0.25 : IDLE_K;
    var Rlocal = mouse.pressed ? R_HOLD : R_NEAR;
    var Flocal = mouse.pressed ? F_HOLD : F_NEAR;
    for (var i = 0; i < bkt.length; i++) {
      var p = bkt[i];
      var tx = targetX(p), ty = targetY(p);
      if (mode === 'gather') {
        if (now >= gatherEndLocal) mode = 'idle';
        var t = (now - gatherStart - p.delay) / p.dur;
        if (t < 0) t = 0; if (t > 1) t = 1;
        var e = 1 - Math.pow(1 - t, 3);
        p.x = p.sx + (tx - p.sx) * e;
        p.y = p.sy + (ty - p.sy) * e;
        p.curAlpha = 0.1 + (p.alpha0 - 0.1) * e;
        continue;
      }
      p.vx += (tx - p.x) * Klocal * dtF;
      p.vy += (ty - p.y) * Klocal * dtF;
      if (mouse.active) {
        var dxm = mouse.x - p.x, dym = mouse.y - p.y;
        var dm = Math.sqrt(dxm * dxm + dym * dym);
        if (dm > 6 && dm < Rlocal) { var f = 1 - dm / Rlocal; p.vx += dxm / dm * f * Flocal * dtF; p.vy += dym / dm * f * Flocal * dtF; }
      }
      if (pose.mode === 'open') {
        var dxs = p.x - pose.x, dys = p.y - pose.y;
        var ds = Math.sqrt(dxs * dxs + dys * dys) || 1;
        if (ds < 480) { var fs = 1 - ds / 480; p.vx += dxs / ds * fs * 0.5 * dtF; p.vy += dys / ds * fs * 0.5 * dtF; }
      } else if (pose.mode === 'fist') {
        p.vx += (view.cx - p.x) * 0.012 * dtF;
        p.vy += (view.cy - p.y) * 0.012 * dtF;
      }
      if (p.vx > 18) p.vx = 18; else if (p.vx < -18) p.vx = -18;
      if (p.vy > 18) p.vy = 18; else if (p.vy < -18) p.vy = -18;
      p.vx *= DAMP; p.vy *= DAMP;
      p.x += p.vx * dtF; p.y += p.vy * dtF;
      p.curAlpha = p.alpha0;
    }
  }

  function update(now, dtF) {
    bobY = Math.sin((now % 6000) / 6000 * Math.PI * 2) * 4;

    if (gesture.state === 'on' && gesture.video &&
        gesture.video.readyState >= 2 &&
        gesture.video.currentTime !== lastVideoTime &&
        now - lastDetectTs >= 80) {
      lastVideoTime = gesture.video.currentTime;
      lastDetectTs = now;
      var res = null;
      try { res = gesture.landmarker.detectForVideo(gesture.video, now); } catch (e) { res = null; }
      handleHands(res && res.landmarks);
    }
    updatePose();

    updateBucket(bucketA, now, dtF);
    updateBucket(bucketB, now, dtF);
    updateBucket(bucketC, now, dtF);
    updateBucket(bucketD, now, dtF);
    updateBucket(bucketE, now, dtF);
    updateBucket(bucketF, now, dtF);
    updateBucket(bucketHL, now, dtF);
    updateStardust();
  }

  function drawBucket(bkt, color) {
    ctx.fillStyle = color;
    for (var i = 0; i < bkt.length; i++) {
      var p = bkt[i];
      ctx.globalAlpha = p.curAlpha;
      var half = p.size / 2;
      ctx.fillRect(p.x - half, p.y - half, p.size, p.size);
    }
  }
  function drawHighlights() {
    if (!hlSprite) return;
    for (var i = 0; i < bucketHL.length; i++) {
      var p = bucketHL[i];
      ctx.globalAlpha = p.curAlpha * 0.85;
      ctx.drawImage(hlSprite, p.x - 1.5, p.y - 1.5);    // 3px sprite，-1.5 居中
    }
    ctx.globalAlpha = 1;
  }
  function renderText() {
    // HAOHAI CAMPUS（字间距 4px 用偏移模拟）
    var mainY = view.cy + view.targetH / 2 + 60;
    ctx.font = '14px "Microsoft YaHei", system-ui, sans-serif';
    ctx.fillStyle = '#e4edf5';
    ctx.globalAlpha = 0.55;
    var label = 'HAOHAI CAMPUS';
    var xPos = view.cx;
    var totalW = 0;
    for (var i = 0; i < label.length; i++) totalW += ctx.measureText(label[i]).width;
    totalW += (label.length - 1) * 4;
    xPos -= totalW / 2;
    for (var j = 0; j < label.length; j++) {
      ctx.fillText(label[j], xPos, mainY);
      xPos += ctx.measureText(label[j]).width + 4;
    }
    // 中文提示
    ctx.font = '12px "Microsoft YaHei", system-ui, sans-serif';
    var tip = '移动鼠标靠近鲸鱼，按住鼠标让粒子聚拢';
    var tw = ctx.measureText(tip).width;
    ctx.globalAlpha = 0.4;
    ctx.fillText(tip, view.cx - tw / 2, mainY + 22);
    ctx.globalAlpha = 1;
  }

  function render() {
    ctx.clearRect(0, 0, W, H);
    renderStardust();
    drawBucket(bucketA, BUCKET_COLORS[0]);
    drawBucket(bucketB, BUCKET_COLORS[1]);
    drawBucket(bucketC, BUCKET_COLORS[2]);
    drawBucket(bucketD, BUCKET_COLORS[3]);
    drawBucket(bucketE, BUCKET_COLORS[4]);
    drawBucket(bucketF, BUCKET_COLORS[5]);
    drawHighlights();
    renderText();
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    if (destroyed) return;
    raf = requestAnimationFrame(frame);
    var dt = now - lastNow; if (dt <= 0) dt = 16.7; if (dt > 50) dt = 50;
    var dtF = dt / 16.7; lastNow = now;
    fpsTick(now);
    beginTargets();
    update(now, dtF);
    render();
  }
  function startLoop() { if (running) return; running = true; lastNow = performance.now(); fpsLast = lastNow; raf = requestAnimationFrame(frame); }
  function stopLoop() { running = false; cancelAnimationFrame(raf); }

  document.addEventListener('visibilitychange', function () { if (!destroyed) document.hidden ? stopLoop() : startLoop(); });
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { if (!destroyed) { applySize(); buildStardust(); } }, 150);
  });

  skipBtn.addEventListener('click', function () { try { localStorage.setItem(SKIP_KEY, '1'); } catch (e) {} destroy(); });
  function destroy() {
    destroyed = true; stopLoop(); releaseCamera(); window.removeEventListener('mouseup', onMouseUp);
    if (layer.parentNode) layer.parentNode.removeChild(layer);
  }
  function onMouseUp() { mouse.pressed = false; }
  window.addEventListener('mouseup', onMouseUp);

  /* ------------------------------------------------------------
   * 启动（异步等待 PNG 加载后再建粒子）
   * ------------------------------------------------------------ */
  applySize();
  buildStardust();
  buildHlSprite();

  loadWhaleSilhouette();  // 异步：onload 里 sampleWhalePoints → buildParticles → startLoop
})();

/* sampleWhalePoints 完成后的钩子 — 在 loadWhaleSilhouette 的 onload/onerror 回调里设 */
window.__haoaiSilhouetteReady = function () {
  // buildParticles 已在 sampleWhalePoints 后直接调
};
