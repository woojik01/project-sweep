/*
 * Project Sweep v0.5 prototype
 * 충격파를 차징해 원거리로 쏘고, 폭발 지점에서 적을 원형으로 날려
 * 벽·적 충돌로 연쇄 피해를 내는 2D 탑다운 로그라이크 액션.
 * 비주얼: 햇살 드는 옥상 정원 아레나 콘셉트의 절차적 픽셀 아트 (외부 에셋 없음)
 * 기획서: docs/GDD.md (github.com/woojik01/project-sweep)
 */
'use strict';

var WORLD_W = 3000;
var WORLD_H = 2000;
var WALL = 40;
var MIN_CRASH_SPEED = 150;  // 이 속도 이하의 충돌은 피해 없음 [초안]
var CHARGE_MAX = 1.2;       // 최대 차징 시간(초) [초안]
var FIRE_COOLDOWN = 0.25;   // 발사 쿨타임(초) [초안]
var KNOCK_DAMPING = 0.9;     // 60 FPS 기준 넉백 감쇠율
var KNOCK_CONTROL_START = 30;
var KNOCK_CONTROL_END = 60;
var KNOCK_CONTROL_MIN = 0.15;
var KNOCK_MAX_SPEED = 1500;
var KNOCK_STOP_SPEED = 6;

/* ---------- 환경 판별 & 설정 ---------- */
var HAS_TOUCH = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
var IS_MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(navigator.userAgent);
var IS_MOBILE = HAS_TOUCH && IS_MOBILE_UA;   // 모바일/PC 구분: 터치 지원 + 모바일 UA
var TOUCH_UI = HAS_TOUCH;                    // 터치 가능 기기(태블릿 포함)는 터치 UI 사용
var DPR = Math.min(2, window.devicePixelRatio || 1); // 렌더링 배율: 캔버스 버퍼 = CSS 픽셀 × DPR (HiDPI 선명도 핵심)
var RES_TEXT = 1;                            // 텍스트 캔버스 해상도(폰트 크기를 버퍼 픽셀로 직접 렌더링)

/* ---------- 정원 팔레트 & 픽셀 드로잉 헬퍼 ---------- */
var PAL = {
  sky: 0xaee3f5, skyLight: 0xd8f2fa,
  grassLight: 0xa5d96a, grass: 0x8bc659, grassDark: 0x6faf44, grassDeep: 0x5a9636,
  soil: 0xa9714b, soilLight: 0xc08a5e, soilDark: 0x7d5233,
  cream: 0xfaf3dc, creamLight: 0xfffbee, creamDark: 0xefe3bd,
  terra: 0xd97e54, terraDark: 0xb35f3e,
  coral: 0xff6f61, coralDark: 0xd94f43,
  leaf: 0x4f9d3f, leafDark: 0x3a7a2e,
  sun: 0xffd166, pollen: 0xfff3b0,
  ink: 0x4a3b2c, inkSoft: 0x6b563f
};

// 격자 셀 단위 픽셀 채우기 (cx, cy는 셀 좌표, s는 셀 크기)
function pxFill(g, cx, cy, color, s) {
  g.fillStyle(color, 1);
  g.fillRect(cx * s, cy * s, s, s);
}
// 셀 단위로 원판/링을 픽셀로 깎는 헬퍼 (결정적: 외부 에셋·랜덤 없음)
function pxDisc(g, cells, s, center, rings) {
  var r = cells / 2;
  for (var y = 0; y < cells; y++) {
    for (var x = 0; x < cells; x++) {
      var d = Math.hypot(x - center, y - center);
      for (var i = 0; i < rings.length; i++) {
        var ring = rings[i];
        var from = ring[0], to = ring[1], color = ring[2];
        if (d >= from && d < to) { pxFill(g, x, y, color, s); break; }
      }
    }
  }
}
// 셀 좌표 기준 결정적 해시(타일이어도 시드 패턴이 일정)
function pxHash(x, y, seed) {
  var v = (x * 73856093 ^ y * 19349663 ^ (seed || 0) * 83492791) >>> 0;
  return (v % 1000) / 1000;
}
// 정원 일지/씨앗 패킷 스타일 픽셀 패널: 잉크 테두리 + 크림 바탕 + 모서리 계단 컷
function pixelPanel(g, x, y, w, h, fill, border, accent, us) {
  var b = Math.max(2, Math.round(us)), s = Math.max(2, Math.round(us));
  g.fillStyle(border, 1);
  g.fillRect(x + s, y, w - 2 * s, h);
  g.fillRect(x, y + s, w, h - 2 * s);
  g.fillStyle(fill, 1);
  g.fillRect(x + s + b, y + b, w - 2 * (s + b), h - 2 * b);
  g.fillRect(x + b, y + s + b, w - 2 * b, h - 2 * (s + b));
  if (accent !== null && accent !== undefined) {
    var ah = Math.round(6 * us);
    g.fillStyle(accent, 1);
    g.fillRect(x + s + b, y + b, w - 2 * (s + b), ah);
    g.fillStyle(fill, 1);
    g.fillRect(x + s + b, y + b + ah, w - 2 * (s + b), Math.max(2, Math.round(2 * us)));
  }
}
// 픽셀 버튼: 리프 그린/테라코타 바탕, 잉크 테두리, 모서리 계단 컷
function pixelButton(g, x, y, w, h, fill, border, us) {
  var b = Math.max(2, Math.round(us)), s = Math.max(2, Math.round(us));
  g.fillStyle(border, 1);
  g.fillRect(x + s, y, w - 2 * s, h);
  g.fillRect(x, y + s, w, h - 2 * s);
  g.fillStyle(fill, 1);
  g.fillRect(x + s + b, y + b, w - 2 * (s + b), h - 2 * (s + b));
  g.fillRect(x + b, y + s + b, w - 2 * b, h - 2 * (s + b));
  g.fillStyle(0xffffff, 0.14);
  g.fillRect(x + s + b, y + b, w - 2 * (s + b), Math.max(2, Math.round(2 * us)));
}

function uiScale(w, h) { return Phaser.Math.Clamp(Math.min(w, h) / 800, 0.72, 1.5); } // 화면 크기별 UI 배율 (CSS 픽셀 기준)
function getBestWave() {
  try {
    var value = Number(localStorage.getItem('sweep_best'));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch (e) { return 0; }
}
function saveBestWave(wave) {
  if (!Number.isFinite(wave) || wave < 0) return;
  try { localStorage.setItem('sweep_best', String(Math.floor(wave))); } catch (e) { }
}
function clearBestWave() {
  try { localStorage.removeItem('sweep_best'); } catch (e) { }
}

var Settings = {
  key: 'sweep_cfg',
  cfg: { shake: true, hitstop: true, vibe: true },
  load: function () {
    try {
      var raw = localStorage.getItem(this.key);
      if (raw) {
        var o = JSON.parse(raw);
        if (typeof o.shake === 'boolean') this.cfg.shake = o.shake;
        if (typeof o.hitstop === 'boolean') this.cfg.hitstop = o.hitstop;
        if (typeof o.vibe === 'boolean') this.cfg.vibe = o.vibe;
      }
    } catch (e) { /* 저장소 접근 불가 시 기본값 */ }
  },
  save: function () {
    try { localStorage.setItem(this.key, JSON.stringify(this.cfg)); } catch (e) { }
  },
  toggle: function (k) { this.cfg[k] = !this.cfg[k]; this.save(); return this.cfg[k]; }
};
Settings.load();

function toggleFullscreen(scene) {
  try {
    if (scene.scale.isFullscreen) scene.scale.stopFullscreen();
    else scene.scale.startFullscreen();
  } catch (e) { /* iOS 사파리 등 전체화면 미지원 브라우저 */ }
}

/* ---------- 텍스처 생성 (절차적 픽셀 아트) ---------- */
class BootScene extends Phaser.Scene {
  constructor() { super('boot'); }
  create() {
    var g = this.add.graphics();
    // 작은 픽셀 점(파티클/잔상) — 꽃가루·꽃잎용
    g.fillStyle(0xffffff, 1); g.fillRect(0, 0, 16, 16);
    g.fillStyle(0xffffff, 0.5); g.fillRect(0, 0, 8, 8);
    g.generateTexture('dot', 16, 16); g.clear();
    // 픽셀 충격파 링: 계단식 원형 링 (씨앗 폭발 파문)
    pxDisc(g, 64, 2, 31.5, [[24, 25.4, PAL.creamLight], [25.4, 28.2, 0xffffff]]);
    g.generateTexture('ring', 128, 128); g.clear();
    // 잔디 타일: 잔디 섬세한 톤 변화 + 풀잎 + 작은 꽃·자갈 (타일스프라이트 1장으로 성능 확보)
    var cell = 2, n = 80;
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        var hsh = pxHash(x, y, 1);
        var base = hsh < 0.55 ? PAL.grass : (hsh < 0.8 ? PAL.grassLight : PAL.grassDark);
        pxFill(g, x, y, base, cell);
      }
    }
    for (var b = 0; b < 46; b++) {
      var bx = Math.floor(pxHash(b, 3, 2) * (n - 1)), by = Math.floor(pxHash(b, 7, 3) * (n - 3));
      pxFill(g, bx, by, PAL.grassDeep, cell); pxFill(g, bx, by + 1, PAL.grassDark, cell);
    }
    for (var f = 0; f < 5; f++) {
      var fx = 3 + Math.floor(pxHash(f, 11, 4) * (n - 6)), fy = 3 + Math.floor(pxHash(f, 13, 5) * (n - 6));
      var petal = f % 2 === 0 ? PAL.creamLight : PAL.coral;
      pxFill(g, fx, fy - 1, petal, cell); pxFill(g, fx, fy + 1, petal, cell);
      pxFill(g, fx - 1, fy, petal, cell); pxFill(g, fx + 1, fy, petal, cell);
      pxFill(g, fx, fy, f % 2 === 0 ? PAL.sun : PAL.sun, cell);
    }
    for (var p = 0; p < 4; p++) {
      var pxp = 2 + Math.floor(pxHash(p, 17, 6) * (n - 4)), pyp = 2 + Math.floor(pxHash(p, 19, 7) * (n - 4));
      pxFill(g, pxp, pyp, PAL.soilLight, cell); pxFill(g, pxp + 1, pyp, PAL.soil, cell);
    }
    g.generateTexture('grassTex', n * cell, n * cell); g.clear();
    // 흙길 타일: 밟아 다진 흙 결
    var sn = 32;
    for (var sy = 0; sy < sn; sy++) {
      for (var sx = 0; sx < sn; sx++) {
        var sh = pxHash(sx, sy, 8);
        pxFill(g, sx, sy, sh < 0.6 ? PAL.soil : (sh < 0.85 ? PAL.soilLight : PAL.soilDark), cell);
      }
    }
    for (var sp = 0; sp < 6; sp++) {
      var spx = Math.floor(pxHash(sp, 23, 9) * (sn - 2)), spy = Math.floor(pxHash(sp, 29, 10) * (sn - 2));
      pxFill(g, spx, spy, PAL.soilDark, cell);
    }
    g.generateTexture('soilTex', sn * cell, sn * cell); g.clear();
    // 외곽 울타리 덤불(헤지) 타일: 진한 잎색 덤불 결 + 가끔 열매 점
    var hn = 32;
    for (var hy = 0; hy < hn; hy++) {
      for (var hx = 0; hx < hn; hx++) {
        var hh = pxHash(hx, hy, 12);
        pxFill(g, hx, hy, hh < 0.5 ? PAL.leafDark : (hh < 0.8 ? PAL.grassDeep : PAL.leaf), cell);
      }
    }
    for (var hb = 0; hb < 5; hb++) {
      var hbx = Math.floor(pxHash(hb, 31, 13) * (hn - 1)), hby = Math.floor(pxHash(hb, 37, 14) * (hn - 1));
      pxFill(g, hbx, hby, PAL.coral, cell);
    }
    g.generateTexture('hedgeTex', hn * cell, hn * cell); g.clear();
    // 플레이어: 짚모자 쓴 정원사 (탑다운) — 크림 모자챙 + 썬 옐로우 관 + 코랄 띠
    pxDisc(g, 16, 3, 7.5, [
      [6.6, 7.5, PAL.ink],
      [5.4, 6.6, PAL.cream],
      [3.8, 5.4, PAL.sun],
      [2.6, 3.8, PAL.terra],
      [0, 2.6, PAL.creamLight]
    ]);
    g.generateTexture('playerTex', 48, 48); g.clear();
    // 기본 적: 가시 돋은 잡초 괴물 — 코랄 둥근 몸 + 잎 가시 + 눈
    pxDisc(g, 12, 3, 5.5, [
      [4.9, 5.6, PAL.ink],
      [0, 4.9, PAL.coral]
    ]);
    // 잎 가시(실루엣 구분용) + 얼룩 + 눈
    pxFill(g, 5, 0, PAL.leafDark, 3); pxFill(g, 2, 1, PAL.leafDark, 3); pxFill(g, 8, 1, PAL.leafDark, 3);
    pxFill(g, 3, 4, PAL.coralDark, 3); pxFill(g, 7, 7, PAL.coralDark, 3);
    pxFill(g, 4, 5, PAL.ink, 3); pxFill(g, 7, 5, PAL.ink, 3);
    pxFill(g, 4, 6, 0xffffff, 3); pxFill(g, 7, 6, 0xffffff, 3);
    g.generateTexture('enemyTex', 36, 36); g.clear();
    // 경량 적: 날개 달린 노란 벌레 — 노란 몸 + 테라코타 줄무늬 + 흰 날개 (빠르고 잘 밀림)
    pxDisc(g, 14, 2, 6.5, [
      [4.6, 5.6, PAL.ink],
      [0, 4.6, PAL.sun]
    ]);
    pxFill(g, 4, 2, PAL.terra, 2); pxFill(g, 9, 2, PAL.terra, 2);
    pxFill(g, 5, 8, PAL.terra, 2); pxFill(g, 8, 8, PAL.terra, 2);
    pxFill(g, 1, 1, 0xffffff, 2); pxFill(g, 2, 1, 0xffffff, 2); pxFill(g, 1, 2, 0xffffff, 2);
    pxFill(g, 11, 1, 0xffffff, 2); pxFill(g, 12, 1, 0xffffff, 2); pxFill(g, 12, 2, 0xffffff, 2);
    pxFill(g, 6, 5, PAL.ink, 2); pxFill(g, 7, 5, PAL.ink, 2);
    g.generateTexture('lightTex', 28, 28); g.clear();
    // 충격파 탄: 씨앗 — 크림 속살 + 썬 코어 + 잉크 껍질
    pxDisc(g, 10, 2, 4.5, [
      [3.9, 4.8, PAL.ink],
      [2.1, 3.9, PAL.creamLight],
      [0, 2.1, PAL.sun]
    ]);
    g.generateTexture('projTex', 20, 20); g.clear();
    this.scene.start('title');
  }
}

/* ---------- 타이틀 ---------- */
class TitleScene extends Phaser.Scene {
  constructor() { super('title'); }
  create() {
    this.ui = [];
    this.settingsOpen = false;
    this.layout();
    this.scale.on('resize', this.layout, this); // 화면 자동 맞춤
    this.events.once('shutdown', () => this.scale.off('resize', this.layout, this));
    this.input.keyboard.on('keydown-F', () => toggleFullscreen(this));
  }
  layout() {
    this.ui.forEach(function (o) { o.destroy(); });
    this.ui = [];
    var w = this.scale.width, h = this.scale.height, cx = w / 2; // 버퍼(디바이스) 픽셀 기준 레이아웃
    var us = this.us = uiScale(w / DPR, h / DPR) * DPR;
    // 하늘 배경 + 픽셀 해와 구름 + 아래쪽 잔디 단
    var bg = this.add.rectangle(cx, h / 2, w, h, PAL.sky).setDepth(-2);
    this.ui.push(bg);
    var skyG = this.add.graphics().setDepth(-1);
    skyG.fillStyle(PAL.skyLight, 1); skyG.fillRect(0, 0, w, Math.round(h * 0.34));
    // 픽셀 해
    var sunR = Math.round(30 * us), sunX = w - Math.round(70 * us), sunY = Math.round(70 * us);
    for (var sy = -sunR; sy <= sunR; sy += Math.max(2, DPR)) {
      var sx = Math.floor(Math.sqrt(Math.max(0, sunR * sunR - sy * sy)));
      skyG.fillStyle(PAL.sun, 1); skyG.fillRect(sunX - sx, sunY + sy, sx * 2, Math.max(2, DPR));
    }
    // 픽셀 구름 2개
    var cloud = (cxC, cyC, s) => {
      var u = Math.max(2, Math.round(s));
      skyG.fillStyle(PAL.creamLight, 1);
      skyG.fillRect(cxC - 6 * u, cyC - u, 12 * u, 2 * u);
      skyG.fillRect(cxC - 4 * u, cyC - 2 * u, 7 * u, u * 3);
      skyG.fillRect(cxC + 1 * u, cyC - 3 * u, 4 * u, u * 4);
    };
    cloud(Math.round(w * 0.22), Math.round(h * 0.14), 3 * us);
    cloud(Math.round(w * 0.55), Math.round(h * 0.26), 2 * us);
    // 잔디 단 + 꽃 점
    var grassH = Math.round(Math.max(46 * us, h * 0.09));
    skyG.fillStyle(PAL.grass, 1); skyG.fillRect(0, h - grassH, w, grassH);
    skyG.fillStyle(PAL.grassDark, 1); skyG.fillRect(0, h - grassH, w, Math.max(2, DPR));
    for (var fY = 0; fY < 14; fY++) {
      var fpx = Math.round((fY + 0.5) * w / 14), fpal = fY % 3;
      skyG.fillStyle(fpal === 0 ? PAL.coral : (fpal === 1 ? PAL.sun : PAL.creamLight), 1);
      skyG.fillRect(fpx, h - grassH + Math.round(grassH * 0.4), Math.max(3, DPR * 2), Math.max(3, DPR * 2));
    }
    var top = Math.max(64 * DPR, h * 0.15);
    this.ui.push(skyG);

    var eyebrow = this.add.text(cx, top - 42 * us, '2D KNOCKBACK ACTION', {
      fontSize: Math.round(12 * us) + 'px', color: '#7d5233', letterSpacing: 3, resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(2);
    var logo = this.add.text(cx, top + 8 * us, 'PROJECT SWEEP', {
      fontSize: Math.round(52 * us) + 'px', color: '#4a3b2c', fontStyle: 'bold',
      letterSpacing: 1, resolution: RES_TEXT, stroke: '#faf3dc', strokeThickness: Math.round(6 * us)
    }).setOrigin(0.5).setDepth(2);
    var subtitle = this.add.text(cx, top + 62 * us, '충격파로 적을 밀어내고, 연쇄 충돌을 일으켜라', {
      fontSize: Math.round(16 * us) + 'px', color: '#5c4a38', resolution: RES_TEXT, stroke: '#faf3dc', strokeThickness: Math.round(3 * us)
    }).setOrigin(0.5).setDepth(2);
    this.ui.push(eyebrow, logo, subtitle);

    var best = getBestWave();
    if (best > 0) {
      this.ui.push(this.add.text(cx, top + 104 * us, 'BEST  /  ' + best + ' WAVE', {
        fontSize: Math.round(13 * us) + 'px', color: '#4a3b2c', letterSpacing: 1, resolution: RES_TEXT
      }).setOrigin(0.5).setDepth(2));
    }
    this.makeButton(cx, top + 184 * us, '일반 모드     ·     HP 3', () => this.scene.start('main', { hardcore: false }), false);
    this.makeButton(cx, top + 254 * us, '하드코어     ·     HP 1', () => this.scene.start('main', { hardcore: true }), true);

    var hint = TOUCH_UI
      ? '왼쪽 드래그: 이동     /     오른쪽 드래그: 조준\n손을 떼면 충격파 발사'
      : 'WASD: 이동     /     마우스: 조준\n클릭 홀드: 차징     ·     놓기: 발사     ·     F: 전체화면';
    this.ui.push(this.add.text(cx, top + 330 * us, hint, {
      fontSize: Math.round(13 * us) + 'px', color: '#5c4a38', align: 'center',
      lineSpacing: 7, wordWrap: { width: w - 48 * DPR }, resolution: RES_TEXT,
      stroke: '#faf3dc', strokeThickness: Math.round(3 * us)
    }).setOrigin(0.5).setDepth(2));
    this.ui.push(this.add.text(w - 16 * DPR, h - 12 * DPR, 'v0.5', {
      fontSize: Math.round(11 * DPR) + 'px', color: '#4a3b2c', resolution: RES_TEXT
    }).setOrigin(1, 1).setDepth(2));

    var gearBg = this.add.rectangle(w - 38 * DPR, 38 * DPR, 40 * DPR, 40 * DPR, PAL.cream)
      .setStrokeStyle(DPR, PAL.ink, 1).setDepth(310).setInteractive({ useHandCursor: true });
    var gear = this.add.text(w - 38 * DPR, 38 * DPR, '≡', {
      fontSize: Math.round(23 * DPR) + 'px', color: '#4a3b2c', resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(311);
    gearBg.on('pointerdown', () => { this.settingsOpen = !this.settingsOpen; this.layout(); });
    this.ui.push(gearBg, gear);
    if (this.settingsOpen) this.drawSettings();
  }
  drawSettings() {
    var w = this.scale.width, h = this.scale.height, cx = w / 2, cy = h / 2; // 버퍼(디바이스) 픽셀 기준
    var us = this.us;
    var pw = Math.min(420 * us, w - 32 * DPR), ph = Math.min(440 * us, h - 48 * DPR);
    var bg = this.add.rectangle(cx, cy, w, h, 0x2c3a22, 0.55).setDepth(300).setInteractive();
    var pg = this.add.graphics().setDepth(301);
    pixelPanel(pg, cx - pw / 2, cy - ph / 2, pw, ph, PAL.cream, PAL.ink, PAL.leaf, us);
    this.ui.push(bg, pg);
    this.ui.push(this.add.text(cx, cy - ph / 2 + 34 * us, '설정', {
      fontSize: Math.round(23 * us) + 'px', color: '#4a3b2c', fontStyle: 'bold', resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(302));
    var self = this;
    var y = cy - ph / 2 + 82 * us;
    var rowH = 43 * us;
    var mkRow = (label, value, cb) => {
      var r = self.add.graphics().setDepth(302);
      var rx = cx - pw / 2 + 20 * us, rw = pw - 40 * us;
      pixelButton(r, rx, y - rowH / 2, rw, rowH, PAL.creamLight, PAL.inkSoft, us * 0.8);
      var tx = self.add.text(rx + 13 * us, y, label, {
        fontSize: Math.round(15 * us) + 'px', color: '#4a3b2c', resolution: RES_TEXT
      }).setOrigin(0, 0.5).setDepth(303);
      var vx = self.add.text(rx + rw - 13 * us, y, value, {
        fontSize: Math.round(14 * us) + 'px', color: '#3a7a2e', resolution: RES_TEXT
      }).setOrigin(1, 0.5).setDepth(303);
      var hit = self.add.rectangle(cx, y, rw, rowH).setInteractive({ useHandCursor: true }).setAlpha(0.001).setDepth(304);
      hit.on('pointerdown', () => { cb(); self.layout(); });
      self.ui.push(r, tx, vx, hit);
      y += rowH + 8 * us;
    };
    var c = Settings.cfg;
    mkRow('화면 흔들림', c.shake ? '켜짐' : '끔', () => Settings.toggle('shake'));
    mkRow('히트스톱', c.hitstop ? '켜짐' : '끔', () => Settings.toggle('hitstop'));
    mkRow('진동', c.vibe ? '켜짐' : '끔', () => Settings.toggle('vibe'));
    mkRow('전체화면', '전환', () => toggleFullscreen(self));
    mkRow('최고 기록', '초기화', () => clearBestWave());
    mkRow('설정 닫기', '닫기', () => { self.settingsOpen = false; });
    var dev = IS_MOBILE ? '모바일 · 터치 조작' : (TOUCH_UI ? '터치 지원 기기' : 'PC · 키보드 / 마우스');
    this.ui.push(this.add.text(cx, cy + ph / 2 - 20 * us, dev, {
      fontSize: Math.round(11 * us) + 'px', color: '#7d5233', resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(302));
  }
  makeButton(x, y, label, cb, danger) {
    var us = this.us;
    var bw = Math.min(340 * us, this.scale.width - 48 * DPR), bh = 54 * us;
    var g = this.add.graphics().setDepth(2);
    var draw = (hot) => {
      g.clear();
      pixelButton(g, x - bw / 2, y - bh / 2, bw, bh,
        danger ? (hot ? PAL.coral : PAL.terraDark) : (hot ? PAL.leaf : PAL.leafDark),
        PAL.ink, us);
    };
    draw(false);
    var tx = this.add.text(x, y, label, {
      fontSize: Math.round(17 * us) + 'px', color: '#faf3dc', fontStyle: 'bold', resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(3);
    var hit = this.add.rectangle(x, y, bw, bh).setInteractive({ useHandCursor: true }).setAlpha(0.001).setDepth(4);
    hit.on('pointerover', () => draw(true));
    hit.on('pointerout', () => draw(false));
    hit.on('pointerdown', cb);
    this.ui.push(g, tx, hit);
    return hit;
  }
}

/* ---------- 메인 게임 ---------- */
class MainScene extends Phaser.Scene {
  constructor() { super('main'); }
  init(data) { this.hardcore = !!(data && data.hardcore); }

  /* 렌더 카메라 지정: 월드 오브젝트는 월드 카메라(DPR 확대)에만, UI는 UI 카메라(무확대)에만 그린다 */
  markWorld(o) {
    var list = Array.isArray(o) ? o : [o];
    for (var i = 0; i < list.length; i++) this.uiCam.ignore(list[i]);
    return o;
  }
  markUi(o) {
    var list = Array.isArray(o) ? o : [o];
    for (var i = 0; i < list.length; i++) this.cameras.main.ignore(list[i]);
    return o;
  }

  create() {
    var world = this.physics.world;
    world.setBounds(WALL, WALL, WORLD_W - WALL * 2, WORLD_H - WALL * 2);
    // 월드 카메라(메인): zoom = DPR → 시야 배율은 기존과 동일, 버퍼 해상도로 선명하게 렌더링
    var cam = this.cameras.main;
    cam.setBounds(0, 0, WORLD_W, WORLD_H);
    cam.setBackgroundColor('#8bc659');
    cam.setZoom(DPR);
    // UI 카메라: 확대 없음. 카메라 목록에서 마지막이라 월드 위에 렌더링됨.
    this.uiCam = this.cameras.add();
    this.us = uiScale(this.scale.width / DPR, this.scale.height / DPR) * DPR; // UI 좌표는 버퍼(디바이스) 픽셀
    this.stickR = 60 * this.us; // 조이스틱 반경(UI 배율 반영)

    // 배경: 잔디 바닥 + 흙길 + 화단·화분 소품, 외곽 덤불 울타리(헤지)
    this.markWorld(this.add.tileSprite(0, 0, WORLD_W, WORLD_H, 'grassTex').setOrigin(0)).setDepth(-2);
    // 흙길: 가로/세로 십자형 산책로 (장식, 게임플레이 영향 없음)
    var pathW = 96;
    this.markWorld(this.add.tileSprite(0, WORLD_H / 2 - pathW / 2, WORLD_W, pathW, 'soilTex').setOrigin(0)).setDepth(-1);
    this.markWorld(this.add.tileSprite(WORLD_W / 2 - pathW / 2, 0, pathW, WORLD_H, 'soilTex').setOrigin(0)).setDepth(-1);
    // 화단 소품: 흙 위 꽃 활짝 (결정적 배치)
    var patchAnchors = [
      [500, 300], [1100, 260], [1900, 420], [2500, 300], [400, 1000],
      [1050, 1750], [1800, 1600], [2550, 1700], [2200, 1050], [700, 1450]
    ];
    for (var pi = 0; pi < patchAnchors.length; pi++) {
      var pa = patchAnchors[pi];
      var pg = this.markWorld(this.add.graphics()).setDepth(-1);
      pg.fillStyle(PAL.ink, 1);
      pg.fillRect(pa[0] - 62, pa[1] - 40, 124, 80);
      pg.fillStyle(PAL.soil, 1);
      pg.fillRect(pa[0] - 58, pa[1] - 36, 116, 72);
      pg.fillStyle(PAL.soilDark, 1);
      for (var pd = 0; pd < 14; pd++) {
        pg.fillRect(pa[0] - 52 + (pd * 37) % 104, pa[1] - 30 + (pd * 23) % 60, 8, 8);
      }
      var flowers = [PAL.coral, PAL.sun, PAL.creamLight, PAL.coral, PAL.sun, PAL.leaf];
      for (var pf = 0; pf < 6; pf++) {
        pg.fillStyle(flowers[pf], 1);
        pg.fillRect(pa[0] - 42 + (pf * 61) % 84, pa[1] - 26 + (pf * 43) % 52, 16, 16);
      }
    }
    // 화분 소품: 테라코타 화분 + 잎 (장식, 충돌 없음)
    var potAnchors = [300, 700, 1500, 2100, 2700, 900, 1300, 2300];
    for (var qi = 0; qi < potAnchors.length; qi++) {
      var qa = potAnchors[qi];
      var qy = qi < 5 ? 560 + (qi % 2) * 900 : 120 + (qi % 3) * 820;
      var qx = qa;
      var qg = this.markWorld(this.add.graphics()).setDepth(-1);
      qg.fillStyle(PAL.ink, 1);
      qg.fillCircle(qx, qy, 30);
      qg.fillStyle(PAL.terra, 1);
      qg.fillCircle(qx, qy, 26);
      qg.fillStyle(PAL.soilDark, 1);
      qg.fillCircle(qx, qy, 18);
      qg.fillStyle(PAL.leafDark, 1);
      qg.fillRect(qx - 12, qy - 10, 10, 20);
      qg.fillRect(qx + 2, qy - 12, 10, 22);
      qg.fillStyle(PAL.leaf, 1);
      qg.fillRect(qx - 9, qy - 6, 6, 12);
      qg.fillRect(qx + 4, qy - 8, 6, 14);
      qg.fillStyle(PAL.sun, 1);
      qg.fillRect(qx - 4, qy - 4, 8, 8);
    }
    // 외곽 울타리 덤불
    this.markWorld(this.add.tileSprite(0, 0, WORLD_W, WALL, 'hedgeTex').setOrigin(0)).setDepth(0);
    this.markWorld(this.add.tileSprite(0, WORLD_H - WALL, WORLD_W, WALL, 'hedgeTex').setOrigin(0)).setDepth(0);
    this.markWorld(this.add.tileSprite(0, 0, WALL, WORLD_H, 'hedgeTex').setOrigin(0)).setDepth(0);
    this.markWorld(this.add.tileSprite(WORLD_W - WALL, 0, WALL, WORLD_H, 'hedgeTex').setOrigin(0)).setDepth(0);
    var wg = this.markWorld(this.add.graphics()).setDepth(0);
    wg.lineStyle(3, PAL.ink, 1);
    wg.strokeRect(1.5, 1.5, WORLD_W - 3, WORLD_H - 3);
    wg.lineStyle(2, PAL.cream, 0.5);
    wg.strokeRect(WALL + 1, WALL + 1, WORLD_W - WALL * 2 - 2, WORLD_H - WALL * 2 - 2);

    // 플레이어
    this.player = this.markWorld(this.physics.add.sprite(600, 500, 'playerTex'));
    this.player.body.setCircle(16, 8, 8);
    this.player.setCollideWorldBounds(true);
    this.player.setDepth(10);
    cam.startFollow(this.player, true, 0.12, 0.12);

    // 상태/강화 수치 [초안: 테스트 후 조정]
    this.stats = {
      maxHP: this.hardcore ? 1 : 3,
      moveSpeed: 260,
      blastMul: 1,      // 폭발 반경 배율
      forceMul: 1,      // 넉백 힘 배율
      chargeMul: 1,     // 차징 속도 배율
      chargeMove: 0.55, // 차징 중 이동 속도 비율
      colDamageMul: 1,  // 충돌 피해 배율
      projSpeedMul: 1,  // 탄속 배율
      bounces: 0        // 탄 벽 반사 횟수
    };
    this.hp = this.stats.maxHP;

    // 입력
    this.keys = this.input.keyboard.addKeys('W,A,S,D');
    this.charge = 0;
    this.charging = false;
    this.cooldown = 0;
    this.iframes = 0;
    this.chargePointerId = null;
    this.joyPointerId = null;
    this.joyBase = null;
    this.joyVec = new Phaser.Math.Vector2(0, 0);
    this.aimPoint = new Phaser.Math.Vector2(700, 400);
    this.aimVec = new Phaser.Math.Vector2(0, 0);
    this.aimTouch = false;
    this.aimBase = null;
    this.input.addPointer(3); // 멀티터치: 이동 + 조준/차징 동시 입력
    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointermove', this.onPointerMove, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.input.on('pointerupoutside', this.onPointerUp, this);
    this.input.on('gameout', this.cancelActiveInput, this);
    this.game.events.on('blur', this.cancelActiveInput, this);
    this.aimG = this.markWorld(this.add.graphics()).setDepth(9);
    // 가상 조이스틱 시각화 (터치 기기)
    var mkStick = (color) => {
      var sc = this.us;
      var base = this.markUi(this.add.circle(0, 0, 56, PAL.ink, 0.28)).setStrokeStyle(2 * DPR, color, 0.85).setScale(sc).setScrollFactor(0).setDepth(95).setVisible(false);
      var thumb = this.markUi(this.add.circle(0, 0, 24, color, 0.75)).setScale(sc).setScrollFactor(0).setDepth(96).setVisible(false);
      return { base: base, thumb: thumb };
    };
    this.stickMove = mkStick(PAL.cream);
    this.stickAim = mkStick(PAL.sun);
    // 화면 크기 변경 대응 + 전체화면 단축키
    this.scale.on('resize', this.onResize, this);
    this.fullscreenKeyHandler = () => {
      if (this.isGameplayInputEnabled()) toggleFullscreen(this);
    };
    this.input.keyboard.on('keydown-F', this.fullscreenKeyHandler);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.onResize, this);
      this.input.off('pointerdown', this.onPointerDown, this);
      this.input.off('pointermove', this.onPointerMove, this);
      this.input.off('pointerup', this.onPointerUp, this);
      this.input.off('pointerupoutside', this.onPointerUp, this);
      this.input.off('gameout', this.cancelActiveInput, this);
      this.game.events.off('blur', this.cancelActiveInput, this);
      this.input.keyboard.off('keydown-F', this.fullscreenKeyHandler);
    });

    // 그룹/충돌
    this.enemies = this.physics.add.group();
    this.projectiles = this.physics.add.group();
    this.enemyImpactPairs = new WeakMap();
    this.enemyCollisionCooldowns = new WeakMap();
    this.physics.add.overlap(this.projectiles, this.enemies, this.onProjHit, null, this);
    // Collider separates overlapping enemy bodies; impact data is stored per enemy pair.
    this.physics.add.collider(this.enemies, this.enemies, this.onEnemyEnemy, this.processEnemyCollision, this);
    this.physics.add.overlap(this.player, this.enemies, this.onPlayerHit, null, this);
    world.on('worldbounds', this.onWorldBounds, this);

    // 파티클 (공용 이미터)
    var mkFx = (tint) => this.markWorld(this.add.particles(0, 0, 'dot', {
      speed: { min: 60, max: 340 }, lifespan: { min: 180, max: 420 },
      scale: { start: 0.7, end: 0 }, blendMode: 'ADD', tint: tint, emitting: false
    })).setDepth(20);
    this.fx = { blue: mkFx(0xffe9a0), red: mkFx(0xff9a8a) };
    // 잔상 전용 이미터(프레임마다 오브젝트를 만들지 않고 재사용) — 꽃가루 잔상
    this.trailFx = this.markWorld(this.add.particles(0, 0, 'dot', {
      lifespan: 250, speed: 0, scale: { start: 0.5, end: 0.1 }, alpha: { start: 0.35, end: 0 },
      blendMode: 'ADD', tint: 0xfff3b0, emitting: false
    })).setDepth(7);

    // 진행 상태
    this.wave = 0;
    this.kills = 0;
    this.maxCombo = 0;
    this.combo = 0;
    this.comboUntil = 0;
    this.selecting = false;
    this.over = false;
    this.waveStarted = false;
    this.selectUi = [];

    // HUD: 정원 일지 스타일 크림 픽셀 패널
    var hud = this.us;
    this.hudPanelG = this.markUi(this.add.graphics().setScrollFactor(0).setDepth(99));
    this.drawHudPanel();
    this.hudHP = this.markUi(this.add.text(27 * hud, 23 * hud, '', {
      fontSize: Math.round(20 * hud) + 'px', color: '#d94f43', fontStyle: 'bold', resolution: RES_TEXT
    })).setScrollFactor(0).setDepth(100);
    this.hudWave = this.markUi(this.add.text(27 * hud, 53 * hud, '', {
      fontSize: Math.round(14 * hud) + 'px', color: '#4a3b2c', fontStyle: 'bold', resolution: RES_TEXT
    })).setScrollFactor(0).setDepth(100);
    this.hudEnemies = this.markUi(this.add.text(27 * hud, 76 * hud, '', {
      fontSize: Math.round(12 * hud) + 'px', color: '#7d5233', resolution: RES_TEXT
    })).setScrollFactor(0).setDepth(100);
    this.comboText = this.markUi(this.add.text(this.scale.width / 2, Math.round(58 * hud), '', {
      fontSize: Math.round(28 * hud) + 'px', color: '#ff6f61', fontStyle: 'bold', resolution: RES_TEXT,
      stroke: '#4a3b2c', strokeThickness: Math.round(4 * hud)
    })).setOrigin(0.5).setScrollFactor(0).setDepth(100);

    this.startWave();
  }

  drawHudPanel() {
    if (!this.hudPanelG) return;
    var hud = this.us;
    this.hudPanelG.clear();
    pixelPanel(this.hudPanelG, 14 * hud, 14 * hud, 204 * hud, 86 * hud, PAL.cream, PAL.ink, null, hud * 0.8);
  }

  /* ---------- 입력 (멀티터치: 이동 + 차징/발사 조이스틱 동시) ---------- */
  isGameplayInputEnabled() {
    return !this.over && !this.selecting;
  }
  cancelActiveInput() {
    this.chargePointerId = null;
    this.charging = false;
    this.charge = 0;
    this.aimTouch = false;
    this.aimBase = null;
    this.aimVec.set(0, 0);
    this.joyPointerId = null;
    this.joyBase = null;
    this.joyVec.set(0, 0);
    if (this.stickMove) {
      this.stickMove.base.setVisible(false);
      this.stickMove.thumb.setVisible(false);
    }
    if (this.stickAim) {
      this.stickAim.base.setVisible(false);
      this.stickAim.thumb.setVisible(false);
    }
    if (this.aimG) this.aimG.clear();
    if (this.player && this.player.body) this.player.setVelocity(0, 0);
  }
  onPointerDown(p) {
    if (!this.isGameplayInputEnabled()) return;
    if (p.wasTouch && TOUCH_UI && p.x < this.scale.width / 2 && this.joyPointerId === null) {
      // 왼쪽 화면: 이동 조이스틱 (UI 좌표 = 버퍼 픽셀)
      this.joyPointerId = p.id;
      this.joyBase = { x: p.x, y: p.y };
      this.joyVec.set(0, 0);
      this.stickMove.base.setPosition(p.x, p.y).setVisible(true);
      this.stickMove.thumb.setPosition(p.x, p.y).setVisible(true);
      return;
    }
    if (this.chargePointerId === null && this.cooldown <= 0) {
      // 오른쪽 터치(차징 조이스틱) 또는 PC 마우스: 차징 시작
      this.chargePointerId = p.id;
      this.charging = true;
      this.charge = 0;
      this.aimTouch = !!(p.wasTouch && TOUCH_UI);
      if (this.aimTouch) {
        this.aimBase = { x: p.x, y: p.y };
        this.aimVec.set(0, 0);
        this.stickAim.base.setPosition(p.x, p.y).setVisible(true);
        this.stickAim.thumb.setPosition(p.x, p.y).setVisible(true);
      } else {
        this.aimPoint.copy(this.cameras.main.getWorldPoint(p.x, p.y));
      }
    }
  }
  onPointerMove(p) {
    if (!this.isGameplayInputEnabled()) return;
    if (p.id === this.joyPointerId && this.joyBase) {
      var dx = p.x - this.joyBase.x, dy = p.y - this.joyBase.y;
      var d = Math.hypot(dx, dy);
      var s = Math.min(1, d / this.stickR);
      this.joyVec.set(d > 4 ? (dx / d) * s : 0, d > 4 ? (dy / d) * s : 0);
      var cl = d > 4 ? Math.min(d, this.stickR) : 0;
      this.stickMove.thumb.setPosition(this.joyBase.x + (dx / (d || 1)) * cl, this.joyBase.y + (dy / (d || 1)) * cl);
      return;
    }
    if (p.id === this.chargePointerId) {
      if (this.aimTouch && this.aimBase) {
        // 조이스틱 방향 = 조준 방향
        var dx2 = p.x - this.aimBase.x, dy2 = p.y - this.aimBase.y;
        var d2 = Math.hypot(dx2, dy2);
        var s2 = Math.min(1, d2 / this.stickR);
        this.aimVec.set(d2 > 4 ? (dx2 / d2) * s2 : 0, d2 > 4 ? (dy2 / d2) * s2 : 0);
        var cl2 = d2 > 4 ? Math.min(d2, this.stickR) : 0;
        this.stickAim.thumb.setPosition(this.aimBase.x + (dx2 / (d2 || 1)) * cl2, this.aimBase.y + (dy2 / (d2 || 1)) * cl2);
      } else {
        this.aimPoint.copy(this.cameras.main.getWorldPoint(p.x, p.y));
      }
    }
  }
  onPointerUp(p) {
    if (p.id === this.joyPointerId) {
      this.joyPointerId = null;
      this.joyBase = null;
      this.joyVec.set(0, 0);
      this.stickMove.base.setVisible(false);
      this.stickMove.thumb.setVisible(false);
      return;
    }
    if (p.id === this.chargePointerId) {
      var shouldFire = this.charging && this.isGameplayInputEnabled();
      this.chargePointerId = null;
      this.aimTouch = false;
      this.aimBase = null;
      this.stickAim.base.setVisible(false);
      this.stickAim.thumb.setVisible(false);
      if (shouldFire) this.fire();
      this.charging = false;
      this.charge = 0;
      this.aimVec.set(0, 0);
    }
  }

  /* ---------- 발사/폭발 ---------- */
  fire() {
    if (this.cooldown > 0) return;
    this.cooldown = FIRE_COOLDOWN;
    var px = this.player.x, py = this.player.y;
    var dx = this.aimPoint.x - px, dy = this.aimPoint.y - py;
    var d = Math.hypot(dx, dy) || 1;
    var charge = Math.max(0.12, this.charge);
    var speed = (430 + 280 * charge) * this.stats.projSpeedMul;
    var p = this.projectiles.create(px + (dx / d) * 26, py + (dy / d) * 26, 'projTex');
    p.setDepth(8);
    p.body.setCircle(7, 3, 3);
    p.setVelocity((dx / d) * speed, (dy / d) * speed);
    p.charge = charge;
    p.bouncesLeft = this.stats.bounces;
    p.dead = false;
    this.markWorld(p);
    this.ringFx(px, py, 30 + 40 * charge, 0xfff3b0, 0.7);
    this.doShake(60, 0.001 + 0.002 * charge);
  }

  explode(x, y, charge) {
    var radius = (90 + 150 * charge) * this.stats.blastMul;
    var force = (340 + 720 * charge) * this.stats.forceMul;
    this.ringFx(x, y, radius, 0xfff3b0, 1);
    this.burstFx(x, y, 0.5 + charge, 'blue');
    this.doShake(90, 0.002 + 0.005 * charge);
    var self = this;
    this.enemies.children.iterate(function (e) {
      if (!e || !e.active || !e.knock) return;
      var dx = e.x - x, dy = e.y - y;
      var d2 = dx * dx + dy * dy;
      if (d2 > (radius + 16) * (radius + 16)) return;
      var d = Math.sqrt(d2) || 1;
      var falloff = 1 - 0.65 * Math.min(1, d / radius);
      var imp = force * falloff * e.knockMul;
      self.addKnockback(e, (dx / d) * imp, (dy / d) * imp);
      // 약한 직접 피해 [초안: 주 피해는 충돌에서 발생]
      self.damageEnemy(e, 0.3 + 1.2 * charge);
    });
    if (charge > 0.6) this.hitstop(45);
  }

  /* ---------- 넉백/피해/처치 ---------- */
  addKnockback(e, x, y) {
    if (!e || !e.active || !e.knock) return;
    e.knock.x += x;
    e.knock.y += y;
    var speed = e.knock.length();
    if (speed > KNOCK_MAX_SPEED) {
      var scale = KNOCK_MAX_SPEED / speed;
      e.knock.x *= scale;
      e.knock.y *= scale;
    }
  }
  damageEnemy(e, dmg) {
    if (!e.active) return;
    e.hp -= dmg;
    e.setTintFill(0xffffff);
    var self = this;
    this.time.delayedCall(60, function () { if (e.active) e.clearTint(); });
    if (e.hp <= 0) this.killEnemy(e);
  }
  killEnemy(e) {
    this.burstFx(e.x, e.y, 0.4, 'red');
    this.kills++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboUntil = this.time.now + 1800;
    if (this.combo >= 2) {
      this.comboText.setText(this.combo + ' 콤보!');
      this.comboText.setScale(1.3);
      this.tweens.add({ targets: this.comboText, scale: 1, duration: 150 });
    }
    e.destroy();
  }
  impactFx(x, y, speed) {
    var s = Math.min(1, speed / 900);
    this.ringFx(x, y, 40 + 90 * s, 0xff9a8a, 0.8);
    this.burstFx(x, y, 0.3 + 0.4 * s, 'red');
    this.doShake(70, 0.003 + 0.005 * s);
    if (s > 0.5) this.hitstop(40);
  }
  hitstop(ms) {
    if (!Settings.cfg.hitstop) return;
    if (this.over || this.selecting || this.physics.world.isPaused) return;
    this.physics.world.pause();
    var self = this;
    this.time.delayedCall(ms, function () {
      if (!self.over && !self.selecting) self.physics.world.resume();
    });
  }

  /* ---------- 충돌 처리 ---------- */
  onProjHit(proj, enemy) {
    if (proj.dead) return;
    proj.dead = true;
    this.explode(proj.x, proj.y, proj.charge);
    proj.destroy();
  }
  processEnemyCollision(e1, e2) {
    if (!e1 || !e2 || !e1.active || !e2.active || !e1.body || !e2.body || !e1.knock || !e2.knock) return false;
    var dx = e2.x - e1.x, dy = e2.y - e1.y;
    var distance = Math.hypot(dx, dy) || 1;
    var nx = dx / distance, ny = dy / distance;
    var rvx = e2.body.velocity.x - e1.body.velocity.x;
    var rvy = e2.body.velocity.y - e1.body.velocity.y;
    // Capture the pre-separation impact data for this exact pair.
    var pairData = this.enemyImpactPairs.get(e1);
    if (!pairData) {
      pairData = new WeakMap();
      this.enemyImpactPairs.set(e1, pairData);
    }
    pairData.set(e2, {
      approach: Math.max(0, -(rvx * nx + rvy * ny)),
      nx: nx,
      ny: ny
    });
    return true;
  }
  takeEnemyCollisionData(e1, e2) {
    var pairData = this.enemyImpactPairs.get(e1);
    if (!pairData) return null;
    var data = pairData.get(e2) || null;
    pairData.delete(e2);
    return data;
  }
  getEnemyPairCooldown(e1, e2) {
    var pairData = this.enemyCollisionCooldowns.get(e1);
    return pairData ? (pairData.get(e2) || 0) : 0;
  }
  setEnemyPairCooldown(e1, e2, until) {
    var firstPairs = this.enemyCollisionCooldowns.get(e1);
    if (!firstPairs) {
      firstPairs = new WeakMap();
      this.enemyCollisionCooldowns.set(e1, firstPairs);
    }
    var secondPairs = this.enemyCollisionCooldowns.get(e2);
    if (!secondPairs) {
      secondPairs = new WeakMap();
      this.enemyCollisionCooldowns.set(e2, secondPairs);
    }
    // Store both directions so callback argument order cannot bypass the cooldown.
    firstPairs.set(e2, until);
    secondPairs.set(e1, until);
  }
  onEnemyEnemy(e1, e2) {
    if (!e1 || !e2 || !e1.active || !e2.active || !e1.body || !e2.body || !e1.knock || !e2.knock) return;
    var collision = this.takeEnemyCollisionData(e1, e2);
    if (!collision) return;

    // Use the approach vector captured before the collider separates the bodies.
    var approach = collision.approach;
    var nx = collision.nx, ny = collision.ny;
    var now = this.time.now;
    if (approach > MIN_CRASH_SPEED && now >= this.getEnemyPairCooldown(e1, e2)) {
      var dmg = (approach - MIN_CRASH_SPEED) * 0.012 * this.stats.colDamageMul;
      this.setEnemyPairCooldown(e1, e2, now + 120);
      // Transfer part of the impact as knockback.
      var transfer = Math.min(approach, 900) * 0.45;
      this.addKnockback(e2, nx * transfer * 0.7, ny * transfer * 0.7);
      this.addKnockback(e1, -nx * transfer * 0.3, -ny * transfer * 0.3);
      this.damageEnemy(e1, dmg);
      this.damageEnemy(e2, dmg);
      this.impactFx((e1.x + e2.x) / 2, (e1.y + e2.y) / 2, approach);
    }
    // Low-speed overlap is resolved by the Arcade Physics collider.
  }
  onWorldBounds(body, up, down, left, right) {
    var e = body.gameObject;
    if (!e || !e.knock || !this.enemies.contains(e)) return;

    // Only the knockback component directed into the contacted wall can cause impact damage.
    var impactSpeed = 0;
    if (left) impactSpeed = Math.max(impactSpeed, -e.knock.x);
    if (right) impactSpeed = Math.max(impactSpeed, e.knock.x);
    if (up) impactSpeed = Math.max(impactSpeed, -e.knock.y);
    if (down) impactSpeed = Math.max(impactSpeed, e.knock.y);

    // Reflect only the knockback component; ordinary enemy pursuit is not reflected.
    var b = 0.5;
    if (left) e.knock.x = Math.abs(e.knock.x) * b;
    if (right) e.knock.x = -Math.abs(e.knock.x) * b;
    if (up) e.knock.y = Math.abs(e.knock.y) * b;
    if (down) e.knock.y = -Math.abs(e.knock.y) * b;

    if (impactSpeed > MIN_CRASH_SPEED && this.time.now > e.dmgCd) {
      e.dmgCd = this.time.now + 100;
      this.damageEnemy(e, (impactSpeed - MIN_CRASH_SPEED) * 0.02 * this.stats.colDamageMul);
      this.impactFx(e.x, e.y, impactSpeed);
    }
  }
  onPlayerHit(player, e) {
    if (this.over || this.time.now < this.iframes || !e.knock) return;
    this.iframes = this.time.now + 1200;
    this.hp--;
    this.doShake(120, 0.008);
    this.cameras.main.flash(120, 255, 111, 97);
    this.uiCam.flash(120, 255, 111, 97);
    this.vibe(60);
    var dx = e.x - player.x, dy = e.y - player.y;
    var d = Math.hypot(dx, dy) || 1;
    this.addKnockback(e, (dx / d) * 260, (dy / d) * 260);
    if (this.hp <= 0) this.gameOver();
  }

  /* ---------- 적/웨이브 ---------- */
  spawnEnemy(x, y, light) {
    var e = this.enemies.create(x, y, light ? 'lightTex' : 'enemyTex');
    if (light) {
      e.body.setCircle(9, 5, 5);
      e.hp = 2 + this.wave * 0.5;
      e.speed = Math.min(200, 140 + this.wave * 3);
      e.knockMul = 1.35;
    } else {
      e.body.setCircle(13, 5, 5);
      e.hp = 4 + this.wave * 1.2;
      e.speed = Math.min(140, 80 + this.wave * 2);
      e.knockMul = 1;
    }
    e.knock = new Phaser.Math.Vector2(0, 0);
    e.dmgCd = this.time.now + 500;
    e.setDepth(5);
    e.setCollideWorldBounds(true);
    e.body.onWorldBounds = true;
    this.markWorld(e);
    return e;
  }
  startWave() {
    this.wave++;
    this.waveStarted = true;
    var count = Math.min(6 + this.wave * 2, 40);
    var lightCount = Math.floor(count * Math.min(0.35, 0.1 + this.wave * 0.03));
    for (var i = 0; i < count; i++) {
      var light = i < lightCount;
      var x, y, tries = 0;
      do {
        x = Phaser.Math.Between(WALL + 60, WORLD_W - WALL - 60);
        y = Phaser.Math.Between(WALL + 60, WORLD_H - WALL - 60);
        tries++;
      } while (Phaser.Math.Distance.Between(x, y, this.player.x, this.player.y) < 450 && tries < 20);
      this.spawnEnemy(x, y, light);
    }
    this.announce('WAVE ' + this.wave);
  }
  onWaveClear() {
    this.selecting = true;
    this.cancelActiveInput();
    this.physics.world.pause();
    this.combo = 0;
    this.comboText.setText('');
    this.vibe(30);
    this.announce('웨이브 클리어!');
    var self = this;
    this.time.delayedCall(700, function () { self.showUpgrades(); });
  }

  /* ---------- 강화 선택 ---------- */
  upgradePool() {
    var pool = [
      { name: '폭발 범위+', desc: '충격파 폭발 반경 +20%', apply: (sc) => { sc.stats.blastMul *= 1.2; } },
      { name: '충격 세기+', desc: '넉백 힘 +20%', apply: (sc) => { sc.stats.forceMul *= 1.2; } },
      { name: '차징 가속', desc: '차징 속도 +25%', apply: (sc) => { sc.stats.chargeMul *= 1.25; } },
      { name: '충돌 피해+', desc: '적 충돌 피해 +25%', apply: (sc) => { sc.stats.colDamageMul *= 1.25; } },
      { name: '이동 속도+', desc: '이동 속도 +10%', apply: (sc) => { sc.stats.moveSpeed *= 1.1; } },
      { name: '차징 이동+', desc: '차징 중 이동 속도 +15%', apply: (sc) => { sc.stats.chargeMove = Math.min(1, sc.stats.chargeMove + 0.15); } },
      { name: '탄속 강화', desc: '충격파 발사 속도 +15%', apply: (sc) => { sc.stats.projSpeedMul *= 1.15; } },
      { name: '벽 반사', desc: '충격파가 벽에 1회 반사됨', apply: (sc) => { sc.stats.bounces += 1; } }
    ];
    if (!this.hardcore) {
      pool.push({ name: '생명력+', desc: '최대 HP +1, 즉시 1 회복', apply: (sc) => { sc.stats.maxHP++; sc.hp = Math.min(sc.stats.maxHP, sc.hp + 1); } });
    }
    return pool;
  }
  showUpgrades() {
    var picks = Phaser.Utils.Array.Shuffle(this.upgradePool()).slice(0, 3);
    var w = this.scale.width, h = this.scale.height, cx = w / 2, cy = h / 2; // 버퍼(디바이스) 픽셀 기준
    var ui = this.us;
    var bg = this.markUi(this.add.rectangle(cx, cy, w, h, 0x2c3a22, 0.55)
      .setScrollFactor(0).setDepth(200)).setInteractive();
    this.selectUi.push(bg);
    var self = this;
    var vertical = w < 760 * DPR;
    var cw = Math.min(250 * ui, vertical ? w - 48 * DPR : (w - 80 * DPR) / 3 - 16 * DPR);
    var ch = (vertical ? 142 : 184) * ui;
    var gapY = 14 * ui;
    var totalH = vertical ? picks.length * (ch + gapY) - gapY : ch;
    var y0 = cy - totalH / 2;
    var headY = Math.max(38 * DPR, y0 - 38 * ui);
    var head = this.markUi(this.add.text(cx, headY, '강화 선택', {
      fontSize: Math.round(28 * ui) + 'px', color: '#faf3dc', fontStyle: 'bold', resolution: RES_TEXT,
      stroke: '#4a3b2c', strokeThickness: Math.round(4 * ui)
    })).setOrigin(0.5).setScrollFactor(0).setDepth(201);
    this.selectUi.push(head);
    picks.forEach(function (u, i) {
      var x = vertical ? cx : cx + (i - 1) * (cw + 16 * ui);
      var y = vertical ? y0 + i * (ch + gapY) : cy;
      var g = self.markUi(self.add.graphics()).setScrollFactor(0).setDepth(201);
      var drawCard = (hot) => {
        g.clear();
        pixelPanel(g, x - cw / 2, y - ch / 2, cw, ch,
          hot ? 0xffedbe : PAL.cream, hot ? PAL.terra : PAL.ink, PAL.leaf, ui * 0.8);
      };
      drawCard(false);
      var index = self.markUi(self.add.text(x - cw / 2 + 16 * ui, y - ch / 2 + 17 * ui, '0' + (i + 1), {
        fontSize: Math.round(12 * ui) + 'px', color: '#7d5233', letterSpacing: 1, resolution: RES_TEXT
      })).setOrigin(0, 0).setScrollFactor(0).setDepth(202);
      var name = self.markUi(self.add.text(x, y - (vertical ? 7 : 20) * ui, u.name, {
        fontSize: Math.round(19 * ui) + 'px', color: '#4a3b2c', fontStyle: 'bold', resolution: RES_TEXT
      })).setOrigin(0.5).setScrollFactor(0).setDepth(202);
      var desc = self.markUi(self.add.text(x, y + (vertical ? 25 : 29) * ui, u.desc, {
        fontSize: Math.round(14 * ui) + 'px', color: '#5c4a38', align: 'center',
        wordWrap: { width: cw - 28 }, resolution: RES_TEXT, lineSpacing: 4
      })).setOrigin(0.5).setScrollFactor(0).setDepth(202);
      var hit = self.markUi(self.add.rectangle(x, y, cw, ch)).setInteractive({ useHandCursor: true }).setAlpha(0.001).setScrollFactor(0).setDepth(203);
      hit.on('pointerover', () => drawCard(true));
      hit.on('pointerout', () => drawCard(false));
      hit.on('pointerdown', () => {
        u.apply(self);
        self.selectUi.forEach(function (o) { o.destroy(); });
        self.selectUi = [];
        self.selecting = false;
        self.physics.world.resume();
        self.startWave();
      });
      self.selectUi.push(g, index, name, desc, hit);
    });
  }

  /* ---------- 종료 ---------- */
  gameOver() {
    this.over = true;
    this.cancelActiveInput();
    this.vibe(120);
    this.physics.world.pause();
    var best = getBestWave();
    if (this.wave > best) saveBestWave(this.wave);
    var w = this.scale.width, h = this.scale.height, cx = w / 2, cy = h / 2; // 버퍼(디바이스) 픽셀 기준
    var ui = this.us;
    this.markUi(this.add.rectangle(cx, cy, w, h, 0x2c3a22, 0.55).setScrollFactor(0).setDepth(200));
    var pw = Math.min(440 * ui, w - 36 * DPR), ph = Math.min(340 * ui, h - 48 * DPR);
    var pg = this.markUi(this.add.graphics()).setScrollFactor(0).setDepth(201);
    pixelPanel(pg, cx - pw / 2, cy - ph / 2, pw, ph, PAL.cream, PAL.ink, PAL.coral, ui);
    this.markUi(this.add.text(cx, cy - ph / 2 + 42 * ui, '게임 종료', {
      fontSize: Math.round(32 * ui) + 'px', color: '#4a3b2c', fontStyle: 'bold', resolution: RES_TEXT
    }).setOrigin(0.5).setScrollFactor(0).setDepth(202));
    var isBest = this.wave >= best && this.wave > 0;
    var self = this;
    var stat = (label, val, dy, color) => {
      self.markUi(self.add.text(cx - pw / 2 + 28 * ui, cy - ph / 2 + 96 * ui + dy, label, {
        fontSize: Math.round(14 * ui) + 'px', color: '#7d5233', resolution: RES_TEXT
      })).setOrigin(0, 0.5).setScrollFactor(0).setDepth(202);
      self.markUi(self.add.text(cx + pw / 2 - 28 * ui, cy - ph / 2 + 96 * ui + dy, val, {
        fontSize: Math.round(16 * ui) + 'px', color: color || '#4a3b2c', fontStyle: 'bold', resolution: RES_TEXT
      })).setOrigin(1, 0.5).setScrollFactor(0).setDepth(202);
    };
    stat('도달 웨이브', String(this.wave), 0, '#4a3b2c');
    stat('처치', String(this.kills), 29 * ui);
    stat('최대 콤보', String(this.maxCombo), 58 * ui);
    stat('최고 기록', isBest ? this.wave + '  갱신!' : best + ' 웨이브', 87 * ui, '#d94f43');
    var btnY = cy + ph / 2 - 42 * ui;
    if (pw >= 370 * ui) {
      this.endButton(cx - pw / 4, btnY, '다시 하기', () => this.scene.restart({ hardcore: this.hardcore }), Math.min(170 * ui, pw / 2 - 26 * ui));
      this.endButton(cx + pw / 4, btnY, '타이틀로', () => this.scene.start('title'), Math.min(170 * ui, pw / 2 - 26 * ui));
    } else {
      this.endButton(cx, btnY - 29 * ui, '다시 하기', () => this.scene.restart({ hardcore: this.hardcore }), pw - 64 * ui);
      this.endButton(cx, btnY + 29 * ui, '타이틀로', () => this.scene.start('title'), pw - 64 * ui);
    }
  }
  endButton(x, y, label, cb, bw) {
    var ui = this.us;
    bw = bw || 190 * ui;
    var bh = 44 * ui;
    var g = this.markUi(this.add.graphics()).setScrollFactor(0).setDepth(202);
    var draw = (hot) => {
      g.clear();
      pixelButton(g, x - bw / 2, y - bh / 2, bw, bh, hot ? PAL.leaf : PAL.leafDark, PAL.ink, ui * 0.8);
    };
    draw(false);
    var tx = this.markUi(this.add.text(x, y, label, {
      fontSize: Math.round(16 * ui) + 'px', color: '#faf3dc', fontStyle: 'bold', resolution: RES_TEXT
    })).setOrigin(0.5).setScrollFactor(0).setDepth(203);
    var hit = this.markUi(this.add.rectangle(x, y, bw, bh)).setInteractive({ useHandCursor: true }).setAlpha(0.001).setScrollFactor(0).setDepth(204);
    hit.on('pointerover', () => draw(true));
    hit.on('pointerout', () => draw(false));
    hit.on('pointerdown', cb);
  }

  /* ---------- 이펙트/연출 ---------- */
  ringFx(x, y, radius, color, alpha) {
    var target = radius / 58;
    var img = this.markWorld(this.add.image(x, y, 'ring')).setTint(color).setAlpha(alpha)
      .setScale(target * 0.2).setDepth(15);
    this.tweens.add({ targets: img, scale: target, alpha: 0, duration: 260 + radius * 0.3, ease: 'Cubic.Out', onComplete: () => img.destroy() });
  }
  burstFx(x, y, power, kind) {
    this.fx[kind || 'blue'].explode(Math.round(8 + 26 * power), x, y);
  }
  announce(msg) {
    var ui = this.us;
    var t = this.markUi(this.add.text(this.scale.width / 2, this.scale.height / 2 - 40 * DPR, msg, {
      fontSize: Math.round(34 * ui) + 'px', color: '#faf3dc', fontStyle: 'bold', resolution: RES_TEXT,
      stroke: '#4a3b2c', strokeThickness: Math.round(5 * ui)
    })).setOrigin(0.5).setScrollFactor(0).setDepth(150);
    this.tweens.add({ targets: t, alpha: 0, y: '-=28', duration: 1200, delay: 450, onComplete: () => t.destroy() });
  }
  drawAim() {
    this.aimG.clear();
    if (!this.charging) return;
    var px = this.player.x, py = this.player.y;
    var dx = this.aimPoint.x - px, dy = this.aimPoint.y - py;
    var d = Math.hypot(dx, dy) || 1;
    var len = 40 + this.charge * 120;
    this.aimG.lineStyle(2 + this.charge * 3, PAL.ink, 0.5 + this.charge * 0.4);
    this.aimG.lineBetween(px, py, px + (dx / d) * len, py + (dy / d) * len);
    this.aimG.lineStyle(3, PAL.ink, 0.9);
    this.aimG.strokeCircle(px, py, 24 + this.charge * 26);
    this.aimG.lineStyle(2, this.charge >= 1 ? PAL.coral : PAL.sun, 0.9);
    this.aimG.strokeCircle(px, py, 24 + this.charge * 26);
  }
  doShake(duration, intensity) {
    if (Settings.cfg.shake) {
      this.cameras.main.shake(duration, intensity);
      this.uiCam.shake(duration, intensity);
    }
  }
  vibe(ms) {
    if (Settings.cfg.vibe && navigator.vibrate) navigator.vibrate(ms);
  }
  onResize() {
    var us = this.us = uiScale(this.scale.width / DPR, this.scale.height / DPR) * DPR;
    var hud = us;
    this.comboText.setX(this.scale.width / 2).setFontSize(Math.round(28 * hud)).setStroke('#4a3b2c', Math.round(4 * hud));
    this.hudHP.setFontSize(Math.round(20 * hud)).setPosition(Math.round(27 * hud), Math.round(23 * hud));
    this.hudWave.setFontSize(Math.round(14 * hud)).setPosition(Math.round(27 * hud), Math.round(53 * hud));
    this.hudEnemies.setFontSize(Math.round(12 * hud)).setPosition(Math.round(27 * hud), Math.round(76 * hud));
    this.drawHudPanel();
    this.stickR = 60 * hud;
    this.stickMove.base.setScale(hud); this.stickMove.thumb.setScale(hud);
    this.stickAim.base.setScale(hud); this.stickAim.thumb.setScale(hud);
  }

  /* ---------- 매 프레임 ---------- */
  update(time, delta) {
    var dt = delta / 1000;
    if (!this.isGameplayInputEnabled()) return;
    this.cooldown = Math.max(0, this.cooldown - dt);

    // 이동 (차징 중 감속)
    var mx = 0, my = 0;
    if (this.keys.A.isDown) mx -= 1;
    if (this.keys.D.isDown) mx += 1;
    if (this.keys.W.isDown) my -= 1;
    if (this.keys.S.isDown) my += 1;
    if (this.joyVec.lengthSq() > 0.01) { mx = this.joyVec.x; my = this.joyVec.y; }
    var m = Math.hypot(mx, my) || 1;
    var speed = this.charging ? this.stats.moveSpeed * this.stats.chargeMove : this.stats.moveSpeed;
    this.player.setVelocity((mx / m) * speed, (my / m) * speed);

    // 조이스틱 조준: 스틱 방향으로 조준점 갱신 (차징 & 발사도 조이스틱)
    if (this.aimTouch && this.aimVec.lengthSq() > 0.001) {
      this.aimPoint.set(this.player.x + this.aimVec.x * 240, this.player.y + this.aimVec.y * 240);
    }

    // 차징
    if (this.charging && this.cooldown <= 0) {
      this.charge = Math.min(1, this.charge + (dt / CHARGE_MAX) * this.stats.chargeMul);
    }
    this.drawAim();

    // 적: 마찰 감속 + 추적 AI
    var self = this;
    this.enemies.children.iterate(function (e) {
      if (!e || !e.active || !e.knock) return;
      var damp = Math.pow(KNOCK_DAMPING, dt * 60);
      e.knock.x *= damp;
      e.knock.y *= damp;
      var knockSpeed = e.knock.length();
      if (knockSpeed < KNOCK_STOP_SPEED) {
        e.knock.set(0, 0);
        knockSpeed = 0;
      }

      var dirX = self.player.x - e.x, dirY = self.player.y - e.y;
      var dist = Math.hypot(dirX, dirY) || 1;
      // Smoothly reduce pursuit control as knockback becomes stronger.
      var knockInfluence = Phaser.Math.Clamp(
        (knockSpeed - KNOCK_CONTROL_START) / (KNOCK_CONTROL_END - KNOCK_CONTROL_START),
        0, 1
      );
      var ctrlFactor = 1 - (1 - KNOCK_CONTROL_MIN) * knockInfluence;
      var ctrl = e.speed * ctrlFactor;
      e.body.setVelocity((dirX / dist) * ctrl + e.knock.x, (dirY / dist) * ctrl + e.knock.y);
    });

    // 투사체: 사거리 끝/벽 도달 시 폭발, 잔상
    this.projectiles.children.iterate(function (p) {
      if (!p || !p.active) return;
      self.trailFx.emitParticleAt(p.x, p.y);
      var b = self.physics.world.bounds;
      var hit = false, nx = 0, ny = 0;
      if (p.x <= b.left + 4) { hit = true; nx = 1; }
      else if (p.x >= b.right - 4) { hit = true; nx = -1; }
      if (p.y <= b.top + 4) { hit = true; ny = 1; }
      else if (p.y >= b.bottom - 4) { hit = true; ny = -1; }
      if (hit) {
        if (p.bouncesLeft > 0) {
          p.bouncesLeft--;
          if (nx) p.body.velocity.x *= -1;
          if (ny) p.body.velocity.y *= -1;
          self.ringFx(p.x, p.y, 30, 0xfff3b0, 0.5);
        } else {
          p.dead = true;
          self.explode(p.x, p.y, p.charge);
          p.destroy();
        }
      }
    });

    // 콤보 윈도우
    if (this.combo > 0 && time > this.comboUntil) {
      this.combo = 0;
      this.comboText.setText('');
    }

    // 웨이브 클리어 체크
    if (this.waveStarted && !this.selecting && this.enemies.countActive(true) === 0) {
      this.onWaveClear();
    }

    // HUD
    var hearts = '';
    for (var i = 0; i < Math.max(0, Math.round(this.hp)); i++) hearts += '\u2665';
    this.hudHP.setText((this.hardcore ? '[하드코어] ' : '') + hearts);
    this.hudWave.setText('웨이브 ' + this.wave);
    this.hudEnemies.setText('남은 적 ' + this.enemies.countActive(true));
  }
}

/* HiDPI 렌더링 구조:
 * - 캔버스 버퍼 = CSS 픽셀 × DPR (텍스트·테두리·UI 전체가 디바이스 해상도로 렌더링)
 * - zoom 1/DPR 로 화면 표시 크기는 CSS 픽셀 그대로 유지
 * - 월드 카메라(메인) zoom = DPR: 게임 시야 배율은 기존과 동일하면서 버퍼 해상도로 선명하게 렌더링
 * - UI 카메라는 확대 없음: HUD/오버레이는 버퍼 픽셀 좌표로 배치
 *   (markWorld → 월드 오브젝트는 월드 카메라에만, markUi → UI는 UI 카메라에만 렌더링)
 * - Phaser 게임 설정의 resolution 속성은 deprecated 되어 실제 동작하지 않으므로 제거
 */
var game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: document.body,
  backgroundColor: '#8bc659',
  pixelArt: true,                 // 픽셀 아트: NEAREST 필터 + 안티에일리어스 off (픽셀 흐림 방지)
  roundPixels: true,
  physics: { default: 'arcade', arcade: { gravity: { y: 0 }, debug: false } },
  scale: {
    mode: Phaser.Scale.NONE,        // 창 크기 변경은 아래 fitCanvas에서 수동 처리
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: Math.round(window.innerWidth * DPR),
    height: Math.round(window.innerHeight * DPR),
    zoom: 1 / DPR                   // 표시 크기 = CSS 픽셀
  },
  input: { activePointers: 5 },     // 멀티터치
  scene: [BootScene, TitleScene, MainScene]
});

function fitCanvas() {
  if (window.innerWidth < 1 || window.innerHeight < 1) return; // 최소화 등 비정상 크기 무시
  game.scale.setGameSize(Math.round(window.innerWidth * DPR), Math.round(window.innerHeight * DPR));
  game.scale.setZoom(1 / DPR);
  var c = game.canvas;
  if (c) {
    c.style.width = window.innerWidth + 'px';
    c.style.height = window.innerHeight + 'px';
  }
}
game.events.once('ready', fitCanvas);
window.addEventListener('resize', fitCanvas);
window.addEventListener('orientationchange', function () { setTimeout(fitCanvas, 80); });
