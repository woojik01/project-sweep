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
    // 격자 타일(그리드 선 + 교차점 도트) — 타일스프라이트 1장으로 성능 확보
    g.lineStyle(1, 0x1a2233, 1);
    g.lineBetween(0.5, 0, 0.5, 160);
    g.lineBetween(0, 0.5, 160, 0.5);
    g.fillStyle(0x2c3852, 0.9);
    g.fillCircle(0.5, 0.5, 2);
    g.generateTexture('gridTex', 160, 160); g.clear();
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
    var w = this.scale.width, h = this.scale.height, cx = w / 2; // 버퍼(디바이스) 픽셀 기준 레이아웃
    var us = this.us = uiScale(w / DPR, h / DPR) * DPR;
    var bg = this.add.rectangle(cx, h / 2, w, h, 0x101114).setDepth(-2);
    var top = Math.max(64 * DPR, h * 0.17);
    this.ui.push(bg);

    var eyebrow = this.add.text(cx, top - 42 * us, '2D KNOCKBACK ACTION', {
      fontSize: Math.round(12 * us) + 'px', color: '#858990', letterSpacing: 3, resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(2);
    var logo = this.add.text(cx, top + 8 * us, 'PROJECT SWEEP', {
      fontSize: Math.round(52 * us) + 'px', color: '#f2f3f4', fontStyle: 'bold',
      letterSpacing: 1, resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(2);
    var subtitle = this.add.text(cx, top + 62 * us, '충격파로 적을 밀어내고, 연쇄 충돌을 일으켜라', {
      fontSize: Math.round(16 * us) + 'px', color: '#a5a8ae', resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(2);
    this.ui.push(eyebrow, logo, subtitle);

    var best = getBestWave();
    if (best > 0) {
      this.ui.push(this.add.text(cx, top + 104 * us, 'BEST  /  ' + best + ' WAVE', {
        fontSize: Math.round(13 * us) + 'px', color: '#c9cbd0', letterSpacing: 1, resolution: RES_TEXT
      }).setOrigin(0.5).setDepth(2));
    }
    this.makeButton(cx, top + 184 * us, '일반 모드     ·     HP 3', () => this.scene.start('main', { hardcore: false }));
    this.makeButton(cx, top + 254 * us, '하드코어     ·     HP 1', () => this.scene.start('main', { hardcore: true }));

    var hint = TOUCH_UI
      ? '왼쪽 드래그: 이동     /     오른쪽 드래그: 조준\n손을 떼면 충격파 발사'
      : 'WASD: 이동     /     마우스: 조준\n클릭 홀드: 차징     ·     놓기: 발사     ·     F: 전체화면';
    this.ui.push(this.add.text(cx, top + 330 * us, hint, {
      fontSize: Math.round(13 * us) + 'px', color: '#858990', align: 'center',
      lineSpacing: 7, wordWrap: { width: w - 48 * DPR }, resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(2));
    this.ui.push(this.add.text(w - 16 * DPR, h - 12 * DPR, 'v0.3', {
      fontSize: Math.round(11 * DPR) + 'px', color: '#666a71', resolution: RES_TEXT
    }).setOrigin(1, 1).setDepth(2));

    var gearBg = this.add.rectangle(w - 38 * DPR, 38 * DPR, 40 * DPR, 40 * DPR, 0x202226)
      .setStrokeStyle(DPR, 0x44474d, 1).setDepth(310).setInteractive({ useHandCursor: true });
    var gear = this.add.text(w - 38 * DPR, 38 * DPR, '≡', {
      fontSize: Math.round(23 * DPR) + 'px', color: '#e5e6e8', resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(311);
    gearBg.on('pointerdown', () => { this.settingsOpen = !this.settingsOpen; this.layout(); });
    this.ui.push(gearBg, gear);
    if (this.settingsOpen) this.drawSettings();
  }
  drawSettings() {
    var w = this.scale.width, h = this.scale.height, cx = w / 2, cy = h / 2; // 버퍼(디바이스) 픽셀 기준
    var us = this.us;
    var pw = Math.min(420 * us, w - 32 * DPR), ph = Math.min(440 * us, h - 48 * DPR);
    var bg = this.add.rectangle(cx, cy, w, h, 0x000000, 0.72).setDepth(300).setInteractive();
    var pg = this.add.graphics().setDepth(301);
    pg.fillStyle(0x17191d, 1);
    pg.fillRect(cx - pw / 2, cy - ph / 2, pw, ph);
    pg.lineStyle(DPR, 0x45484e, 1);
    pg.strokeRect(cx - pw / 2, cy - ph / 2, pw, ph);
    this.ui.push(bg, pg);
    this.ui.push(this.add.text(cx, cy - ph / 2 + 34 * us, '설정', {
      fontSize: Math.round(23 * us) + 'px', color: '#f0f1f2', fontStyle: 'bold', resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(302));
    var self = this;
    var y = cy - ph / 2 + 82 * us;
    var rowH = 43 * us;
    var mkRow = (label, value, cb) => {
      var r = self.add.graphics().setDepth(302);
      var rx = cx - pw / 2 + 20 * us, rw = pw - 40 * us;
      r.fillStyle(0x202226, 1);
      r.fillRect(rx, y - rowH / 2, rw, rowH);
      r.lineStyle(DPR, 0x36393f, 1);
      r.strokeRect(rx, y - rowH / 2, rw, rowH);
      var tx = self.add.text(rx + 13 * us, y, label, {
        fontSize: Math.round(15 * us) + 'px', color: '#e0e1e3', resolution: RES_TEXT
      }).setOrigin(0, 0.5).setDepth(303);
      var vx = self.add.text(rx + rw - 13 * us, y, value, {
        fontSize: Math.round(14 * us) + 'px', color: '#b8bbc0', resolution: RES_TEXT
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
      fontSize: Math.round(11 * us) + 'px', color: '#858990', resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(302));
  }
  makeButton(x, y, label, cb) {
    var us = this.us;
    var bw = Math.min(340 * us, this.scale.width - 48 * DPR), bh = 54 * us;
    var g = this.add.graphics().setDepth(2);
    var draw = (hot) => {
      g.clear();
      g.fillStyle(hot ? 0x34373d : 0x24272c, 1);
      g.fillRect(x - bw / 2, y - bh / 2, bw, bh);
      g.lineStyle(DPR, hot ? 0xd5d7da : 0x555960, 1);
      g.strokeRect(x - bw / 2, y - bh / 2, bw, bh);
    };
    draw(false);
    var tx = this.add.text(x, y, label, {
      fontSize: Math.round(17 * us) + 'px', color: '#f0f1f2', resolution: RES_TEXT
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
    cam.setBackgroundColor('#0b0d12');
    cam.setZoom(DPR);
    // UI 카메라: 확대 없음. 카메라 목록에서 마지막이라 월드 위에 렌더링됨.
    this.uiCam = this.cameras.add();
    this.us = uiScale(this.scale.width / DPR, this.scale.height / DPR) * DPR; // UI 좌표는 버퍼(디바이스) 픽셀
    this.stickR = 60 * this.us; // 조이스틱 반경(UI 배율 반영)

    // 배경: 그라데이션 + 격자 + 교차점, 외곽 네온 벽
    var bgG = this.markWorld(this.add.graphics()).setDepth(-2);
    bgG.fillGradientStyle(0x121828, 0x121828, 0x06080f, 0x06080f, 1);
    bgG.fillRect(0, 0, WORLD_W, WORLD_H);
    var grid = this.markWorld(this.add.tileSprite(0, 0, WORLD_W, WORLD_H, 'gridTex').setOrigin(0)).setDepth(-1);
    var wg = this.markWorld(this.add.graphics()).setDepth(0);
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
    this.player = this.markWorld(this.physics.add.sprite(600, 500, 'playerTex'));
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
    this.input.on('pointerupoutside', this.onPointerUp, this);
    this.input.on('gameout', this.cancelActiveInput, this);
    this.game.events.on('blur', this.cancelActiveInput, this);
    this.aimG = this.markWorld(this.add.graphics()).setDepth(9);
    // 가상 조이스틱 시각화 (터치 기기)
    var mkStick = (color) => {
      var sc = this.us;
      var base = this.markUi(this.add.circle(0, 0, 56, 0x1c2233, 0.4)).setStrokeStyle(2 * DPR, color, 0.6).setScale(sc).setScrollFactor(0).setDepth(95).setVisible(false);
      var thumb = this.markUi(this.add.circle(0, 0, 24, color, 0.5)).setScale(sc).setScrollFactor(0).setDepth(96).setVisible(false);
      return { base: base, thumb: thumb };
    };
    this.stickMove = mkStick(0xb9bdc4);
    this.stickAim = mkStick(0xf0f1f2);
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
    this.fx = { blue: mkFx(0x7ef0ff), red: mkFx(0xff93a6) };
    // 잔상 전용 이미터(프레임마다 오브젝트를 만들지 않고 재사용)
    this.trailFx = this.markWorld(this.add.particles(0, 0, 'dot', {
      lifespan: 250, speed: 0, scale: { start: 0.5, end: 0.1 }, alpha: { start: 0.35, end: 0 },
      blendMode: 'ADD', tint: 0x7ef0ff, emitting: false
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

    // Minimal HUD: monochrome panels, compact labels and clear hierarchy.
    var hud = this.us;
    this.hudPanel = this.markUi(this.add.rectangle(14 * hud, 14 * hud, 204 * hud, 86 * hud, 0x17191d, 0.94)
      .setOrigin(0).setScrollFactor(0).setDepth(99)).setStrokeStyle(DPR, 0x45484e, 1);
    this.hudHP = this.markUi(this.add.text(27 * hud, 23 * hud, '', {
      fontSize: Math.round(20 * hud) + 'px', color: '#f0f1f2', fontStyle: 'bold', resolution: RES_TEXT
    })).setScrollFactor(0).setDepth(100);
    this.hudWave = this.markUi(this.add.text(27 * hud, 53 * hud, '', {
      fontSize: Math.round(14 * hud) + 'px', color: '#c5c7cb', resolution: RES_TEXT
    })).setScrollFactor(0).setDepth(100);
    this.hudEnemies = this.markUi(this.add.text(27 * hud, 76 * hud, '', {
      fontSize: Math.round(12 * hud) + 'px', color: '#858990', resolution: RES_TEXT
    })).setScrollFactor(0).setDepth(100);
    this.comboText = this.markUi(this.add.text(this.scale.width / 2, Math.round(58 * hud), '', {
      fontSize: Math.round(28 * hud) + 'px', color: '#f0f1f2', fontStyle: 'bold', resolution: RES_TEXT
    })).setOrigin(0.5).setScrollFactor(0).setDepth(100);

    this.startWave();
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
    this.cameras.main.flash(120, 255, 60, 80);
    this.uiCam.flash(120, 255, 60, 80);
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
    var bg = this.markUi(this.add.rectangle(cx, cy, w, h, 0x090a0c, 0.82)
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
      fontSize: Math.round(28 * ui) + 'px', color: '#f0f1f2', fontStyle: 'bold', resolution: RES_TEXT
    })).setOrigin(0.5).setScrollFactor(0).setDepth(201);
    this.selectUi.push(head);
    picks.forEach(function (u, i) {
      var x = vertical ? cx : cx + (i - 1) * (cw + 16 * ui);
      var y = vertical ? y0 + i * (ch + gapY) : cy;
      var g = self.markUi(self.add.graphics()).setScrollFactor(0).setDepth(201);
      var drawCard = (hot) => {
        g.clear();
        g.fillStyle(hot ? 0x303339 : 0x202226, 1);
        g.fillRect(x - cw / 2, y - ch / 2, cw, ch);
        g.lineStyle(DPR, hot ? 0xd5d7da : 0x4a4d53, 1);
        g.strokeRect(x - cw / 2, y - ch / 2, cw, ch);
      };
      drawCard(false);
      var index = self.markUi(self.add.text(x - cw / 2 + 16 * ui, y - ch / 2 + 17 * ui, '0' + (i + 1), {
        fontSize: Math.round(12 * ui) + 'px', color: '#858990', letterSpacing: 1, resolution: RES_TEXT
      })).setOrigin(0, 0).setScrollFactor(0).setDepth(202);
      var name = self.markUi(self.add.text(x, y - (vertical ? 7 : 20) * ui, u.name, {
        fontSize: Math.round(19 * ui) + 'px', color: '#f0f1f2', fontStyle: 'bold', resolution: RES_TEXT
      })).setOrigin(0.5).setScrollFactor(0).setDepth(202);
      var desc = self.markUi(self.add.text(x, y + (vertical ? 25 : 29) * ui, u.desc, {
        fontSize: Math.round(14 * ui) + 'px', color: '#b8bbc0', align: 'center',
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
    this.markUi(this.add.rectangle(cx, cy, w, h, 0x090a0c, 0.82).setScrollFactor(0).setDepth(200));
    var pw = Math.min(440 * ui, w - 36 * DPR), ph = Math.min(340 * ui, h - 48 * DPR);
    var pg = this.markUi(this.add.graphics()).setScrollFactor(0).setDepth(201);
    pg.fillStyle(0x17191d, 1);
    pg.fillRect(cx - pw / 2, cy - ph / 2, pw, ph);
    pg.lineStyle(DPR, 0x555960, 1);
    pg.strokeRect(cx - pw / 2, cy - ph / 2, pw, ph);
    this.markUi(this.add.text(cx, cy - ph / 2 + 42 * ui, '게임 종료', {
      fontSize: Math.round(32 * ui) + 'px', color: '#f0f1f2', fontStyle: 'bold', resolution: RES_TEXT
    }).setOrigin(0.5).setScrollFactor(0).setDepth(202));
    var isBest = this.wave >= best && this.wave > 0;
    var self = this;
    var stat = (label, val, dy, color) => {
      self.markUi(self.add.text(cx - pw / 2 + 28 * ui, cy - ph / 2 + 96 * ui + dy, label, {
        fontSize: Math.round(14 * ui) + 'px', color: '#92969d', resolution: RES_TEXT
      })).setOrigin(0, 0.5).setScrollFactor(0).setDepth(202);
      self.markUi(self.add.text(cx + pw / 2 - 28 * ui, cy - ph / 2 + 96 * ui + dy, val, {
        fontSize: Math.round(16 * ui) + 'px', color: color || '#f0f1f2', fontStyle: 'bold', resolution: RES_TEXT
      })).setOrigin(1, 0.5).setScrollFactor(0).setDepth(202);
    };
    stat('도달 웨이브', String(this.wave), 0, '#f0f1f2');
    stat('처치', String(this.kills), 29 * ui);
    stat('최대 콤보', String(this.maxCombo), 58 * ui);
    stat('최고 기록', isBest ? this.wave + '  갱신!' : best + ' 웨이브', 87 * ui, '#d5d7da');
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
      g.fillStyle(hot ? 0x34373d : 0x24272c, 1);
      g.fillRect(x - bw / 2, y - bh / 2, bw, bh);
      g.lineStyle(DPR, hot ? 0xd5d7da : 0x555960, 1);
      g.strokeRect(x - bw / 2, y - bh / 2, bw, bh);
    };
    draw(false);
    var tx = this.markUi(this.add.text(x, y, label, {
      fontSize: Math.round(16 * ui) + 'px', color: '#f0f1f2', resolution: RES_TEXT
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
      fontSize: Math.round(34 * ui) + 'px', color: '#f0f1f2', fontStyle: 'bold', resolution: RES_TEXT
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
    this.aimG.lineStyle(2 + this.charge * 3, 0xe4e6e9, 0.35 + this.charge * 0.4);
    this.aimG.lineBetween(px, py, px + (dx / d) * len, py + (dy / d) * len);
    this.aimG.lineStyle(3, 0xf0f1f2, 0.8);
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
    this.comboText.setX(this.scale.width / 2).setFontSize(Math.round(28 * hud));
    this.hudHP.setFontSize(Math.round(20 * hud)).setPosition(Math.round(27 * hud), Math.round(23 * hud));
    this.hudWave.setFontSize(Math.round(14 * hud)).setPosition(Math.round(27 * hud), Math.round(53 * hud));
    this.hudEnemies.setFontSize(Math.round(12 * hud)).setPosition(Math.round(27 * hud), Math.round(76 * hud));
    this.hudPanel.setSize(Math.round(204 * hud), Math.round(86 * hud));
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
  backgroundColor: '#0b0d12',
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
