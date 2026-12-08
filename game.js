/*
 * Project Sweep v0.1 prototype
 * 충격파를 차징해 원거리로 쏘고, 폭발 지점에서 적을 원형으로 날려
 * 벽·적 충돌로 연쇄 피해를 내는 2D 탑다운 로그라이크 액션.
 * 기획서: docs/GDD.md (github.com/woojik01/project-sweep)
 */
'use strict';

var WORLD_W = 3000;
var WORLD_H = 2000;
var WALL = 40;
var MIN_CRASH_SPEED = 150;  // 이 속도 이하의 충돌은 피해 없음 [초안]
var CHARGE_MAX = 1.2;       // 최대 차징 시간(초) [초안]
var FIRE_COOLDOWN = 0.25;   // 발사 쿨타임(초) [초안]

/* ---------- 환경 판별 & 설정 ---------- */
var HAS_TOUCH = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
var IS_MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(navigator.userAgent);
var IS_MOBILE = HAS_TOUCH && IS_MOBILE_UA;   // 모바일/PC 구분: 터치 지원 + 모바일 UA
var TOUCH_UI = HAS_TOUCH;                    // 터치 가능 기기(태블릿 포함)는 터치 UI 사용
var RES_TEXT = Math.min(2, window.devicePixelRatio || 1); // 텍스트 렌더링 해상도(HiDPI 대응)

function uiScale(w, h) { return Phaser.Math.Clamp(Math.min(w, h) / 800, 0.72, 1.5); } // 화면 크기별 UI 배율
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

/* ---------- 텍스처 생성 ---------- */
class BootScene extends Phaser.Scene {
  constructor() { super('boot'); }
  create() {
    var g = this.add.graphics();
    // 작은 원(파티클/잔상)
    g.fillStyle(0xffffff, 1); g.fillCircle(8, 8, 8);
    g.generateTexture('dot', 16, 16); g.clear();
    // 링(충격파 이펙트)
    g.lineStyle(5, 0xffffff, 1); g.strokeCircle(64, 64, 58);
    g.generateTexture('ring', 128, 128); g.clear();
    // 플레이어: 외곽 글로우 + 밝은 코어
    g.fillStyle(0x7ea6ff, 0.16); g.fillCircle(22, 22, 21);
    g.fillStyle(0x141b2e, 1); g.fillCircle(22, 22, 16);
    g.lineStyle(3, 0x9db8ff, 1); g.strokeCircle(22, 22, 16);
    g.fillStyle(0x7ef0ff, 1); g.fillCircle(22, 22, 5);
    g.generateTexture('playerTex', 44, 44); g.clear();
    // 기본 적: 글로우 + 코어
    g.fillStyle(0xd9455f, 0.2); g.fillCircle(18, 18, 17);
    g.fillStyle(0xd9455f, 1); g.fillCircle(18, 18, 13);
    g.lineStyle(2.5, 0xff93a6, 1); g.strokeCircle(18, 18, 13);
    g.fillStyle(0xffd9df, 1); g.fillCircle(18, 18, 4);
    g.generateTexture('enemyTex', 36, 36); g.clear();
    // 경량 적 (빠르고 잘 밀림)
    g.fillStyle(0xffa63d, 0.2); g.fillTriangle(14, 1, 27, 24, 1, 24);
    g.fillStyle(0xffa63d, 1); g.fillTriangle(14, 4, 24, 22, 4, 22);
    g.lineStyle(2, 0xffcf8a, 1); g.strokeTriangle(14, 4, 24, 22, 4, 22);
    g.generateTexture('lightTex', 28, 26); g.clear();
    // 충격파 탄: 글로우 탄체
    g.fillStyle(0x7ef0ff, 0.35); g.fillCircle(10, 10, 9);
    g.fillStyle(0xd6ffff, 1); g.fillCircle(10, 10, 5);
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
    var w = this.scale.width, h = this.scale.height, cx = w / 2;
    var us = this.us = uiScale(w, h);

    // 배경: 그라데이션 + 격자 + 떠오르는 파티클
    var bg = this.add.graphics().setDepth(-2);
    bg.fillGradientStyle(0x111729, 0x111729, 0x06080f, 0x06080f, 1);
    bg.fillRect(0, 0, w, h);
    var grid = this.add.graphics().setDepth(-1);
    grid.lineStyle(1, 0x1a2233, 1);
    for (var gx = 0; gx <= w; gx += 80) grid.lineBetween(gx, 0, gx, h);
    for (var gy = 0; gy <= h; gy += 80) grid.lineBetween(0, gy, w, gy);
    this.ui.push(bg, grid);
    var amb = this.add.particles(0, 0, 'dot', {
      x: { min: 0, max: w }, y: h + 8,
      lifespan: 7000, speedY: { min: -18, max: -46 }, speedX: { min: -6, max: 6 },
      scale: { start: 0.18, end: 0 }, alpha: { start: 0.35, end: 0 },
      quantity: 1, frequency: 260, blendMode: 'ADD', tint: [0x7ef0ff, 0x7ea6ff]
    }).setDepth(0);
    this.ui.push(amb);

    var top = Math.max(70, h * 0.15);
    var logo = this.add.text(cx, top, 'PROJECT SWEEP', { fontSize: Math.round(58 * us) + 'px', color: '#8ff4ff', fontStyle: 'bold', resolution: RES_TEXT })
      .setOrigin(0.5).setDepth(2);
    logo.setShadow(0, 4, '#0d5f7a', 20, false, true);
    this.ui.push(logo);
    var line = this.add.graphics().setDepth(2);
    line.lineStyle(2, 0x7ef0ff, 0.45);
    line.lineBetween(cx - 210 * us, top + 46 * us, cx + 210 * us, top + 46 * us);
    this.ui.push(line);
    this.ui.push(this.add.text(cx, top + 74 * us, '차징 충격파로 적을 날려 연쇄 충돌을 일으켜라', { fontSize: Math.round(19 * us) + 'px', color: '#aab3c8', resolution: RES_TEXT }).setOrigin(0.5).setDepth(2));
    var best = Number(localStorage.getItem('sweep_best') || 0);
    if (best > 0) {
      this.ui.push(this.add.text(cx, top + 110 * us, '최고 기록  ' + best + ' 웨이브', { fontSize: Math.round(18 * us) + 'px', color: '#ffd75e', resolution: RES_TEXT }).setOrigin(0.5).setDepth(2));
    }
    this.makeButton(cx, top + 200 * us, '일반 모드  (HP 3)', () => this.scene.start('main', { hardcore: false }));
    this.makeButton(cx, top + 278 * us, '하드코어  (HP 1)', () => this.scene.start('main', { hardcore: true }));
    var hint = (TOUCH_UI
      ? '왼쪽 화면 드래그 = 이동 조이스틱\n오른쪽 화면을 잡고 돌리면 조준 + 차징, 손을 떼면 발사'
      : 'WASD 이동 + 마우스 조준, 클릭 홀드로 차징 후 놓으면 발사\nF 키 = 전체화면');
    this.ui.push(this.add.text(cx, top + 370 * us, hint,
      { fontSize: Math.round(14 * us) + 'px', color: '#7f879c', align: 'center', lineSpacing: 8, wordWrap: { width: w - 60 }, resolution: RES_TEXT }).setOrigin(0.5).setDepth(2));
    this.ui.push(this.add.text(w - 14, h - 12, 'v0.3', { fontSize: '12px', color: '#4a5568', resolution: RES_TEXT }).setOrigin(1, 1).setDepth(2));

    // 설정 버튼 (타이틀 오른쪽 위)
    var gearBg = this.add.circle(w - 44, 44, 26, 0x141c30, 0.9).setStrokeStyle(2, 0x3a5a8a, 1).setDepth(310).setInteractive({ useHandCursor: true });
    var gear = this.add.text(w - 44, 43, '⚙', { fontSize: '26px', color: '#cfe0ff', resolution: RES_TEXT }).setOrigin(0.5).setDepth(311);
    gearBg.on('pointerover', () => gearBg.setStrokeStyle(2, 0x7ef0ff, 1));
    gearBg.on('pointerout', () => gearBg.setStrokeStyle(2, 0x3a5a8a, 1));
    gearBg.on('pointerdown', () => { this.settingsOpen = !this.settingsOpen; this.layout(); });
    this.ui.push(gearBg, gear);
    if (this.settingsOpen) this.drawSettings();
  }
  drawSettings() {
    var w = this.scale.width, h = this.scale.height, cx = w / 2, cy = h / 2;
    var us = this.us;
    var pw = Math.min(440 * us, w - 32), ph = Math.min(520 * us, h - 60);
    var bg = this.add.rectangle(cx, cy, w, h, 0x04060b, 0.78).setDepth(300).setInteractive();
    var pg = this.add.graphics().setDepth(301);
    pg.fillStyle(0x10182b, 0.98);
    pg.fillRoundedRect(cx - pw / 2, cy - ph / 2, pw, ph, 16 * us);
    pg.lineStyle(2, 0x7ea6ff, 0.7);
    pg.strokeRoundedRect(cx - pw / 2, cy - ph / 2, pw, ph, 16 * us);
    this.ui.push(bg, pg);
    this.ui.push(this.add.text(cx, cy - ph / 2 + 34 * us, '설정', { fontSize: Math.round(24 * us) + 'px', color: '#8ff4ff', fontStyle: 'bold', resolution: RES_TEXT }).setOrigin(0.5).setDepth(302));
    var self = this;
    var y = cy - ph / 2 + 84 * us;
    var rowH = 46 * us;
    var mkRow = (label, value, valueColor, cb) => {
      var r = self.add.graphics().setDepth(302);
      var rx = cx - pw / 2 + 24 * us, rw = pw - 48 * us;
      var drawRow = (hot) => {
        r.clear();
        r.fillStyle(hot ? 0x1c2740 : 0x161e33, 1);
        r.fillRoundedRect(rx, y - rowH / 2, rw, rowH, 10 * us);
        r.lineStyle(1, hot ? 0x7ef0ff : 0x2c3a58, hot ? 0.9 : 0.8);
        r.strokeRoundedRect(rx, y - rowH / 2, rw, rowH, 10 * us);
      };
      drawRow(false);
      var tx = self.add.text(rx + 16 * us, y, label, { fontSize: Math.round(16 * us) + 'px', color: '#e8ecf5', resolution: RES_TEXT }).setOrigin(0, 0.5).setDepth(303);
      var vx = self.add.text(rx + rw - 16 * us, y, value, { fontSize: Math.round(15 * us) + 'px', color: valueColor, fontStyle: 'bold', resolution: RES_TEXT }).setOrigin(1, 0.5).setDepth(303);
      var hit = self.add.rectangle(cx, y, rw, rowH).setInteractive({ useHandCursor: true }).setAlpha(0.001).setDepth(304);
      hit.on('pointerover', () => drawRow(true));
      hit.on('pointerout', () => drawRow(false));
      hit.on('pointerdown', () => { cb(); self.layout(); });
      self.ui.push(r, tx, vx, hit);
      y += rowH + 10 * us;
    };
    var c = Settings.cfg;
    var on = '#7ef0ff', off = '#5a6478';
    mkRow('화면 흔들림', c.shake ? '켜짐' : '끔', c.shake ? on : off, () => Settings.toggle('shake'));
    mkRow('히트스톱(명중 시 정지)', c.hitstop ? '켜짐' : '끔', c.hitstop ? on : off, () => Settings.toggle('hitstop'));
    mkRow('진동(지원 기기)', c.vibe ? '켜짐' : '끔', c.vibe ? on : off, () => Settings.toggle('vibe'));
    mkRow('전체화면', '전환', '#ffd75e', () => toggleFullscreen(self));
    mkRow('최고 기록', '초기화', '#ff93a6', () => { try { localStorage.removeItem('sweep_best'); } catch (e) { } });
    mkRow('설정 닫기', '닫기', '#8b93a7', () => { self.settingsOpen = false; });
    var dev = IS_MOBILE ? '이 기기: 모바일 (터치 조작)' : (TOUCH_UI ? '이 기기: 터치 지원 기기' : '이 기기: PC (마우스/키보드)');
    this.ui.push(this.add.text(cx, cy + ph / 2 - 24 * us, dev, { fontSize: Math.round(12 * us) + 'px', color: '#6a7488', resolution: RES_TEXT }).setOrigin(0.5).setDepth(302));
  }
  makeButton(x, y, label, cb) {
    var us = this.us;
    var bw = 360 * us, bh = 58 * us;
    var g = this.add.graphics().setDepth(2);
    var draw = (hot) => {
      g.clear();
      g.fillStyle(hot ? 0x1f2c4d : 0x151d31, 1);
      g.fillRoundedRect(x - bw / 2, y - bh / 2, bw, bh, 12 * us);
      g.lineStyle(2, hot ? 0x7ef0ff : 0x3a5a8a, hot ? 1 : 0.9);
      g.strokeRoundedRect(x - bw / 2, y - bh / 2, bw, bh, 12 * us);
    };
    draw(false);
    var tx = this.add.text(x, y, label, { fontSize: Math.round(21 * us) + 'px', color: '#e8ecf5', resolution: RES_TEXT }).setOrigin(0.5).setDepth(3);
    var hit = this.add.rectangle(x, y, bw, bh).setInteractive({ useHandCursor: true }).setAlpha(0.001).setDepth(4);
    hit.on('pointerover', () => { draw(true); tx.setColor('#8ff4ff'); });
    hit.on('pointerout', () => { draw(false); tx.setColor('#e8ecf5'); });
    hit.on('pointerdown', cb);
    this.ui.push(g, tx, hit);
    return hit;
  }
}

/* ---------- 메인 게임 ---------- */
class MainScene extends Phaser.Scene {
  constructor() { super('main'); }
  init(data) { this.hardcore = !!(data && data.hardcore); }

  create() {
    var world = this.physics.world;
    world.setBounds(WALL, WALL, WORLD_W - WALL * 2, WORLD_H - WALL * 2);
    var cam = this.cameras.main;
    cam.setBounds(0, 0, WORLD_W, WORLD_H);
    cam.setBackgroundColor('#0b0d12');
    this.us = uiScale(this.scale.width, this.scale.height);
    var z = this.viewZoom();
    cam.setZoom(z); // 화면이 작으면 시야를 넓게
    this.stickR = 60 * this.us / z; // 조이스틱 반경(UI 배율 반영)

    // 배경: 그라데이션 + 격자 + 교차점, 외곽 네온 벽
    var bgG = this.add.graphics().setDepth(-2);
    bgG.fillGradientStyle(0x121828, 0x121828, 0x06080f, 0x06080f, 1);
    bgG.fillRect(0, 0, WORLD_W, WORLD_H);
    var grid = this.add.graphics().setDepth(-1);
    grid.lineStyle(1, 0x1a2233, 1);
    for (var x = 0; x <= WORLD_W; x += 160) grid.lineBetween(x, 0, x, WORLD_H);
    for (var y = 0; y <= WORLD_H; y += 160) grid.lineBetween(0, y, WORLD_W, y);
    var dg = this.add.graphics().setDepth(-1);
    dg.fillStyle(0x2c3852, 0.9);
    for (var gx = 0; gx <= WORLD_W; gx += 160) {
      for (var gy = 0; gy <= WORLD_H; gy += 160) dg.fillCircle(gx, gy, 2);
    }
    var wg = this.add.graphics().setDepth(0);
    wg.fillStyle(0x1a2334, 1);
    wg.fillRect(0, 0, WORLD_W, WALL);
    wg.fillRect(0, WORLD_H - WALL, WORLD_W, WALL);
    wg.fillRect(0, 0, WALL, WORLD_H);
    wg.fillRect(WORLD_W - WALL, 0, WALL, WORLD_H);
    wg.lineStyle(3, 0x3d5a80, 1);
    wg.strokeRect(1.5, 1.5, WORLD_W - 3, WORLD_H - 3);
    wg.lineStyle(1, 0x7ef0ff, 0.22);
    wg.strokeRect(WALL + 1, WALL + 1, WORLD_W - WALL * 2 - 2, WORLD_H - WALL * 2 - 2);

    // 플레이어
    this.player = this.physics.add.sprite(600, 500, 'playerTex');
    this.player.body.setCircle(16, 6, 6);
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
    this.aimG = this.add.graphics().setDepth(9);
    // 가상 조이스틱 시각화 (터치 기기)
    var mkStick = (color) => {
      var sc = this.us / z;
      var base = this.add.circle(0, 0, 56, 0x1c2233, 0.4).setStrokeStyle(2, color, 0.6).setScale(sc).setScrollFactor(0).setDepth(95).setVisible(false);
      var thumb = this.add.circle(0, 0, 24, color, 0.5).setScale(sc).setScrollFactor(0).setDepth(96).setVisible(false);
      return { base: base, thumb: thumb };
    };
    this.stickMove = mkStick(0x7ea6ff);
    this.stickAim = mkStick(0x7ef0ff);
    // 화면 크기 변경 대응 + 전체화면 단축키
    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => this.scale.off('resize', this.onResize, this));
    this.input.keyboard.on('keydown-F', () => { if (!this.over && !this.selecting) toggleFullscreen(this); });

    // 그룹/충돌
    this.enemies = this.physics.add.group();
    this.projectiles = this.physics.add.group();
    this.physics.add.overlap(this.projectiles, this.enemies, this.onProjHit, null, this);
    this.physics.add.overlap(this.enemies, this.enemies, this.onEnemyEnemy, null, this);
    this.physics.add.overlap(this.player, this.enemies, this.onPlayerHit, null, this);
    world.on('worldbounds', this.onWorldBounds, this);

    // 파티클 (공용 이미터)
    var mkFx = (tint) => this.add.particles(0, 0, 'dot', {
      speed: { min: 60, max: 340 }, lifespan: { min: 180, max: 420 },
      scale: { start: 0.7, end: 0 }, blendMode: 'ADD', tint: tint, emitting: false
    }).setDepth(20);
    this.fx = { blue: mkFx(0x7ef0ff), red: mkFx(0xff93a6) };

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

    // HUD
    // HUD (UI 배율 적용)
    var hud = this.us / z;
    this.hudPanel = this.add.rectangle(Math.round(12 * hud), Math.round(12 * hud), Math.round(216 * hud), Math.round(96 * hud), 0x0a0f1c, 0.6)
      .setOrigin(0).setScrollFactor(0).setDepth(99).setStrokeStyle(1, 0x33415e, 1);
    this.hudHP = this.add.text(Math.round(26 * hud), Math.round(22 * hud), '', { fontSize: Math.round(22 * hud) + 'px', color: '#ff93a6', fontStyle: 'bold', resolution: RES_TEXT }).setScrollFactor(0).setDepth(100);
    this.hudWave = this.add.text(Math.round(26 * hud), Math.round(54 * hud), '', { fontSize: Math.round(17 * hud) + 'px', color: '#e8ecf5', resolution: RES_TEXT }).setScrollFactor(0).setDepth(100);
    this.hudEnemies = this.add.text(Math.round(26 * hud), Math.round(80 * hud), '', { fontSize: Math.round(14 * hud) + 'px', color: '#8b93a7', resolution: RES_TEXT }).setScrollFactor(0).setDepth(100);
    this.comboText = this.add.text(this.scale.width / 2, Math.round(64 * hud), '', { fontSize: Math.round(30 * hud) + 'px', color: '#ffd75e', fontStyle: 'bold', resolution: RES_TEXT })
      .setOrigin(0.5).setScrollFactor(0).setDepth(100);
    this.comboText.setShadow(0, 3, '#7a4b00', 12, false, true);

    this.startWave();
  }

  /* ---------- 입력 (멀티터치: 이동 + 차징/발사 조이스틱 동시) ---------- */
  onPointerDown(p) {
    if (this.over || this.selecting) return;
    if (p.wasTouch && TOUCH_UI && p.x < this.scale.width / 2 && this.joyPointerId === null) {
      // 왼쪽 화면: 이동 조이스틱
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
        this.aimPoint.set(p.worldX, p.worldY);
      }
    }
  }
  onPointerMove(p) {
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
        this.aimPoint.set(p.worldX, p.worldY);
      }
    }
  }
  onPointerUp(p) {
    if (p.id === this.joyPointerId) {
      this.joyPointerId = null; this.joyBase = null; this.joyVec.set(0, 0);
      this.stickMove.base.setVisible(false); this.stickMove.thumb.setVisible(false);
      return;
    }
    if (p.id === this.chargePointerId) {
      this.chargePointerId = null;
      this.aimTouch = false; this.aimBase = null;
      this.stickAim.base.setVisible(false); this.stickAim.thumb.setVisible(false);
      if (this.charging && !this.over && !this.selecting) this.fire();
      this.charging = false;
      this.charge = 0;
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
    this.ringFx(px, py, 30 + 40 * charge, 0x7ef0ff, 0.7);
    this.doShake(60, 0.001 + 0.002 * charge);
  }

  explode(x, y, charge) {
    var radius = (90 + 150 * charge) * this.stats.blastMul;
    var force = (340 + 720 * charge) * this.stats.forceMul;
    this.ringFx(x, y, radius, 0x7ef0ff, 1);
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
      e.knock.x += (dx / d) * imp;
      e.knock.y += (dy / d) * imp;
      // 약한 직접 피해 [초안: 주 피해는 충돌에서 발생]
      self.damageEnemy(e, 0.3 + 1.2 * charge);
    });
    if (charge > 0.6) this.hitstop(45);
  }

  /* ---------- 피해/처치 ---------- */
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
    this.ringFx(x, y, 40 + 90 * s, 0xffb0c0, 0.8);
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
  onEnemyEnemy(e1, e2) {
    if (!e1.knock || !e2.knock) return;
    var dx = e2.x - e1.x, dy = e2.y - e1.y;
    var d = Math.hypot(dx, dy) || 1;
    var nx = dx / d, ny = dy / d;
    var rvx = e2.body.velocity.x - e1.body.velocity.x;
    var rvy = e2.body.velocity.y - e1.body.velocity.y;
    var approach = -(rvx * nx + rvy * ny);
    if (approach > MIN_CRASH_SPEED && this.time.now > e1.dmgCd && this.time.now > e2.dmgCd) {
      var dmg = (approach - MIN_CRASH_SPEED) * 0.012 * this.stats.colDamageMul;
      e1.dmgCd = e2.dmgCd = this.time.now + 120;
      // 넉백 일부 전달 + 날아가는 쪽 감속
      var transfer = Math.min(approach, 900) * 0.45;
      e2.knock.x += nx * transfer * 0.7; e2.knock.y += ny * transfer * 0.7;
      e1.knock.x -= nx * transfer * 0.3; e1.knock.y -= ny * transfer * 0.3;
      this.damageEnemy(e1, dmg);
      this.damageEnemy(e2, dmg);
      this.impactFx((e1.x + e2.x) / 2, (e1.y + e2.y) / 2, approach);
    } else {
      // 느린 접촉은 가볍게 밀어내기만
      e1.knock.x -= nx * 30; e1.knock.y -= ny * 30;
      e2.knock.x += nx * 30; e2.knock.y += ny * 30;
    }
  }
  onWorldBounds(body, up, down, left, right) {
    var e = body.gameObject;
    if (!e || !e.knock || !this.enemies.contains(e)) return;
    // 넉백 성분 벽 반사 (바운스는 수동 처리)
    var b = 0.5;
    if (left) e.knock.x = Math.abs(e.knock.x) * b;
    if (right) e.knock.x = -Math.abs(e.knock.x) * b;
    if (up) e.knock.y = Math.abs(e.knock.y) * b;
    if (down) e.knock.y = -Math.abs(e.knock.y) * b;
    // 벽 충돌 피해: 벽에 닿기 직전 속도에 비례
    var speed = e.lastSpeed || 0;
    if (speed > MIN_CRASH_SPEED && this.time.now > e.dmgCd) {
      e.dmgCd = this.time.now + 100;
      this.damageEnemy(e, (speed - MIN_CRASH_SPEED) * 0.02 * this.stats.colDamageMul);
      this.impactFx(e.x, e.y, speed);
    }
  }
  onPlayerHit(player, e) {
    if (this.over || this.time.now < this.iframes || !e.knock) return;
    this.iframes = this.time.now + 1200;
    this.hp--;
    this.doShake(120, 0.008);
    this.cameras.main.flash(120, 255, 60, 80);
    this.vibe(60);
    var dx = e.x - player.x, dy = e.y - player.y;
    var d = Math.hypot(dx, dy) || 1;
    e.knock.x += (dx / d) * 260; e.knock.y += (dy / d) * 260;
    if (this.hp <= 0) this.gameOver();
  }

  /* ---------- 적/웨이브 ---------- */
  spawnEnemy(x, y, light) {
    var e = this.enemies.create(x, y, light ? 'lightTex' : 'enemyTex');
    if (light) {
      e.body.setCircle(9, 5, 6);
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
    e.lastSpeed = 0;
    e.dmgCd = this.time.now + 500;
    e.setDepth(5);
    e.setCollideWorldBounds(true);
    e.body.onWorldBounds = true;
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
    var w = this.scale.width, h = this.scale.height, cx = w / 2, cy = h / 2;
    var ui = this.us / this.viewZoom();
    var bg = this.add.rectangle(cx, cy, cx * 2, cy * 2, 0x04060b, 0.74)
      .setScrollFactor(0).setDepth(200).setInteractive();
    this.selectUi.push(bg);
    var head = this.add.text(cx, Math.max(70, cy - 220 * ui), '강화 선택', { fontSize: Math.round(34 * ui) + 'px', color: '#8ff4ff', fontStyle: 'bold', resolution: RES_TEXT })
      .setOrigin(0.5).setScrollFactor(0).setDepth(201);
    head.setShadow(0, 3, '#0d5f7a', 14, false, true);
    this.selectUi.push(head);
    var accents = [0x7ef0ff, 0xffd75e, 0xff93a6];
    var icons = ['\u2726', '\u26a1', '\u2694'];
    var self = this;
    var vertical = w < 760; // 좁은 화면에서는 세로 배치
    var cw = Math.min(250 * ui, vertical ? w - 60 : (w - 80) / 3 - 16);
    var ch = (vertical ? 150 : 200) * ui;
    var gapY = 18 * ui;
    var totalH = vertical ? picks.length * (ch + gapY) - gapY : ch;
    var y0 = cy - totalH / 2;
    picks.forEach(function (u, i) {
      var x = vertical ? cx : cx + (i - 1) * (cw + 16 * ui);
      var y = vertical ? y0 + i * (ch + gapY) : cy;
      var accent = accents[i % 3];
      var accentCss = '#' + accent.toString(16).padStart(6, '0');
      var g = self.add.graphics().setScrollFactor(0).setDepth(201);
      var drawCard = (hot) => {
        g.clear();
        g.fillStyle(hot ? 0x1a2440 : 0x141b2e, 1);
        g.fillRoundedRect(x - cw / 2, y - ch / 2, cw, ch, 14 * ui);
        g.lineStyle(2, hot ? accent : 0x33415e, hot ? 1 : 0.9);
        g.strokeRoundedRect(x - cw / 2, y - ch / 2, cw, ch, 14 * ui);
      };
      drawCard(false);
      var icon = self.add.text(x, y - ch / 2 + 30 * ui, icons[i % 3], { fontSize: Math.round(24 * ui) + 'px', color: accentCss, resolution: RES_TEXT })
        .setOrigin(0.5).setScrollFactor(0).setDepth(202);
      var name = self.add.text(x, y - (vertical ? 8 : 24) * ui, u.name, { fontSize: Math.round(21 * ui) + 'px', color: '#e8ecf5', fontStyle: 'bold', resolution: RES_TEXT })
        .setOrigin(0.5).setScrollFactor(0).setDepth(202);
      var desc = self.add.text(x, y + (vertical ? 26 : 30) * ui, u.desc, { fontSize: Math.round(14 * ui) + 'px', color: '#9aa3b8', align: 'center', wordWrap: { width: cw - 28 }, resolution: RES_TEXT })
        .setOrigin(0.5).setScrollFactor(0).setDepth(202);
      var hit = self.add.rectangle(x, y, cw, ch).setInteractive({ useHandCursor: true }).setAlpha(0.001).setScrollFactor(0).setDepth(203);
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
      self.selectUi.push(g, icon, name, desc, hit);
    });
  }

  /* ---------- 종료 ---------- */
  gameOver() {
    this.over = true;
    this.charging = false;
    this.vibe(120);
    this.physics.world.pause();
    var best = Number(localStorage.getItem('sweep_best') || 0);
    if (this.wave > best) localStorage.setItem('sweep_best', String(this.wave));
    var w = this.scale.width, h = this.scale.height, cx = w / 2, cy = h / 2;
    var ui = this.us / this.viewZoom();
    this.add.rectangle(cx, cy, w, h, 0x04060b, 0.72).setScrollFactor(0).setDepth(200);
    var pw = Math.min(460 * ui, w - 40), ph = Math.min(360 * ui, h - 60);
    var pg = this.add.graphics().setScrollFactor(0).setDepth(201);
    pg.fillStyle(0x10182b, 0.97);
    pg.fillRoundedRect(cx - pw / 2, cy - ph / 2, pw, ph, 16 * ui);
    pg.lineStyle(2, 0xff93a6, 0.55);
    pg.strokeRoundedRect(cx - pw / 2, cy - ph / 2, pw, ph, 16 * ui);
    var t1 = this.add.text(cx, cy - ph / 2 + 52 * ui, '게임 오버', { fontSize: Math.round(44 * ui) + 'px', color: '#ff93a6', fontStyle: 'bold', resolution: RES_TEXT })
      .setOrigin(0.5).setScrollFactor(0).setDepth(202);
    t1.setShadow(0, 4, '#5a1626', 16, false, true);
    var isBest = this.wave >= best && this.wave > 0;
    var self = this;
    var stat = (label, val, dy, color) => {
      self.add.text(cx - pw / 2 + 40 * ui, cy - ph / 2 + 110 * ui + dy, label, { fontSize: Math.round(16 * ui) + 'px', color: '#8b93a7', resolution: RES_TEXT })
        .setOrigin(0, 0.5).setScrollFactor(0).setDepth(202);
      self.add.text(cx + pw / 2 - 40 * ui, cy - ph / 2 + 110 * ui + dy, val, { fontSize: Math.round(18 * ui) + 'px', color: color || '#e8ecf5', fontStyle: 'bold', resolution: RES_TEXT })
        .setOrigin(1, 0.5).setScrollFactor(0).setDepth(202);
    };
    stat('도달 웨이브', String(this.wave), 0, '#ffd75e');
    stat('처치', String(this.kills), 30 * ui);
    stat('최대 콤보', String(this.maxCombo), 60 * ui);
    stat('최고 기록', isBest ? this.wave + '  갱신!' : best + ' 웨이브', 90 * ui, isBest ? '#7ef0ff' : '#e8ecf5');
    var btnY = cy + ph / 2 - 44 * ui;
    if (pw >= 380 * ui) {
      this.endButton(cx - pw / 4, btnY, '다시 하기', () => this.scene.restart({ hardcore: this.hardcore }), Math.min(180 * ui, pw / 2 - 30 * ui));
      this.endButton(cx + pw / 4, btnY, '타이틀로', () => this.scene.start('title'), Math.min(180 * ui, pw / 2 - 30 * ui));
    } else {
      this.endButton(cx, btnY - 32 * ui, '다시 하기', () => this.scene.restart({ hardcore: this.hardcore }), pw - 80 * ui);
      this.endButton(cx, btnY + 32 * ui, '타이틀로', () => this.scene.start('title'), pw - 80 * ui);
    }
  }
  endButton(x, y, label, cb, bw) {
    var ui = this.us / this.viewZoom();
    bw = bw || 200 * ui;
    var bh = 46 * ui;
    var g = this.add.graphics().setScrollFactor(0).setDepth(202);
    var draw = (hot) => {
      g.clear();
      g.fillStyle(hot ? 0x233258 : 0x1a2338, 1);
      g.fillRoundedRect(x - bw / 2, y - bh / 2, bw, bh, 10 * ui);
      g.lineStyle(2, hot ? 0x7ef0ff : 0x3a5a8a, hot ? 1 : 0.9);
      g.strokeRoundedRect(x - bw / 2, y - bh / 2, bw, bh, 10 * ui);
    };
    draw(false);
    var tx = this.add.text(x, y, label, { fontSize: Math.round(18 * ui) + 'px', color: '#e8ecf5', resolution: RES_TEXT }).setOrigin(0.5).setScrollFactor(0).setDepth(203);
    var hit = this.add.rectangle(x, y, bw, bh).setInteractive({ useHandCursor: true }).setAlpha(0.001).setScrollFactor(0).setDepth(204);
    hit.on('pointerover', () => { draw(true); tx.setColor('#8ff4ff'); });
    hit.on('pointerout', () => { draw(false); tx.setColor('#e8ecf5'); });
    hit.on('pointerdown', cb);
  }
  endButton(x, y, label, cb) {
    var r = this.add.rectangle(x, y, 210, 50, 0x1c2233).setStrokeStyle(2, 0x7ea6ff)
      .setInteractive({ useHandCursor: true }).setScrollFactor(0).setDepth(201);
    this.add.text(x, y, label, { fontSize: '20px', color: '#e8ecf5' }).setOrigin(0.5).setScrollFactor(0).setDepth(202);
    r.on('pointerover', () => r.setFillStyle(0x27304a));
    r.on('pointerout', () => r.setFillStyle(0x1c2233));
    r.on('pointerdown', cb);
  }

  /* ---------- 이펙트/연출 ---------- */
  ringFx(x, y, radius, color, alpha) {
    var target = radius / 58;
    var img = this.add.image(x, y, 'ring').setTint(color).setAlpha(alpha)
      .setScale(target * 0.2).setDepth(15);
    this.tweens.add({ targets: img, scale: target, alpha: 0, duration: 260 + radius * 0.3, ease: 'Cubic.Out', onComplete: () => img.destroy() });
  }
  burstFx(x, y, power, kind) {
    this.fx[kind || 'blue'].explode(Math.round(8 + 26 * power), x, y);
  }
  announce(msg) {
    var ui = this.us / this.viewZoom();
    var t = this.add.text(this.scale.width / 2, this.scale.height / 2 - 40, msg,
      { fontSize: Math.round(42 * ui) + 'px', color: '#8ff4ff', fontStyle: 'bold', resolution: RES_TEXT }).setOrigin(0.5).setScrollFactor(0).setDepth(150);
    t.setShadow(0, 4, '#0d5f7a', 18, false, true);
    this.tweens.add({ targets: t, alpha: 0, y: '-=40', duration: 1400, delay: 500, onComplete: () => t.destroy() });
  }
  drawAim() {
    this.aimG.clear();
    if (!this.charging) return;
    var px = this.player.x, py = this.player.y;
    var dx = this.aimPoint.x - px, dy = this.aimPoint.y - py;
    var d = Math.hypot(dx, dy) || 1;
    var len = 40 + this.charge * 120;
    this.aimG.lineStyle(2 + this.charge * 3, 0x7ef0ff, 0.35 + this.charge * 0.4);
    this.aimG.lineBetween(px, py, px + (dx / d) * len, py + (dy / d) * len);
    this.aimG.lineStyle(3, 0x7ef0ff, 0.8);
    this.aimG.strokeCircle(px, py, 24 + this.charge * 26);
  }

  doShake(duration, intensity) {
    if (Settings.cfg.shake) this.cameras.main.shake(duration, intensity);
  }
  vibe(ms) {
    if (Settings.cfg.vibe && navigator.vibrate) navigator.vibrate(ms);
  }
  viewZoom() {
    // 화면이 좁으면(폰 등) 카메라를 줄여 시야 확보
    return Phaser.Math.Clamp(Math.min(this.scale.width, this.scale.height) / 900, 0.55, 1);
  }
  onResize() {
    var us = this.us = uiScale(this.scale.width, this.scale.height);
    var z = this.viewZoom();
    this.cameras.main.setZoom(z);
    var hud = us / z;
    this.comboText.setX(this.scale.width / 2).setFontSize(Math.round(30 * hud));
    this.hudHP.setFontSize(Math.round(22 * hud)).setPosition(Math.round(26 * hud), Math.round(22 * hud));
    this.hudWave.setFontSize(Math.round(17 * hud)).setPosition(Math.round(26 * hud), Math.round(54 * hud));
    this.hudEnemies.setFontSize(Math.round(14 * hud)).setPosition(Math.round(26 * hud), Math.round(80 * hud));
    this.hudPanel.setSize(Math.round(216 * hud), Math.round(96 * hud));
    this.stickR = 60 * hud;
    this.stickMove.base.setScale(hud); this.stickMove.thumb.setScale(hud);
    this.stickAim.base.setScale(hud); this.stickAim.thumb.setScale(hud);
  }

  /* ---------- 매 프레임 ---------- */
  update(time, delta) {
    var dt = delta / 1000;
    if (this.over) return;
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
      var damp = Math.pow(0.9, dt * 60);
      e.knock.x *= damp; e.knock.y *= damp;
      var dirX = self.player.x - e.x, dirY = self.player.y - e.y;
      var dist = Math.hypot(dirX, dirY) || 1;
      var ctrl = e.knock.length() > 60 ? e.speed * 0.15 : e.speed;
      e.body.setVelocity((dirX / dist) * ctrl + e.knock.x, (dirY / dist) * ctrl + e.knock.y);
      e.lastSpeed = e.body.velocity.length(); // 피격 직전 속도 기록
    });

    // 투사체: 사거리 끝/벽 도달 시 폭발, 잔상
    this.projectiles.children.iterate(function (p) {
      if (!p || !p.active) return;
      var trail = self.add.image(p.x, p.y, 'dot').setTint(0x7ef0ff).setAlpha(0.35).setScale(0.5).setDepth(7);
      self.tweens.add({ targets: trail, alpha: 0, scale: 0.1, duration: 250, onComplete: () => trail.destroy() });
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
          self.ringFx(p.x, p.y, 30, 0x7ef0ff, 0.5);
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

new Phaser.Game({
  type: Phaser.AUTO,
  parent: document.body,
  backgroundColor: '#0b0d12',
  physics: { default: 'arcade', arcade: { gravity: { y: 0 }, debug: false } },
  scale: {
    mode: Phaser.Scale.RESIZE,      // 화면 자동 맞춤: 창/기기 크기에 맞춰 캔버스 조정
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: window.innerWidth,
    height: window.innerHeight
  },
  input: { activePointers: 5 },     // 멀티터치
  scene: [BootScene, TitleScene, MainScene]
});
