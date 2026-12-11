/*
 * Project Sweep v1.0 — 비주얼 리디자인
 * 다크 SF / 폐기된 연구 시설 컨셉의 콜드 블루 픽셀 아트로 전면 리디자인.
 * 게임플레이 시스템(차징 충격파, 넉백 연쇄, 웨이브, 강화)은 v0.x 로직을 그대로 유지한다.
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

/* ---------- 비주얼 아이덴티티: 콜드 블루 팔레트 ---------- */
var PAL = {
  VOID: 0x090d12,     // 블랙 — 최심부 배경/그림자
  PANEL: 0x18232d,    // 다크 블루 그레이 — 바닥·패널
  METAL: 0x344653,    // 블루 그레이 — 금속 구조물
  CYAN: 0x48dde0,     // 시안 — 플레이어 능력/장비 조명
  LIGHT: 0xd5dee3,    // 라이트 그레이 — 하이라이트/플레이어 코트
  RED: 0xd94141,      // 비상 red — 인간 적/비상등
  YELLOW: 0xe5b544,   // 기계 yellow — 기계 적
  PURPLE: 0xa46ad9    // 특수 purple — 실험체 적
};
var CSS = {
  VOID: '#090d12', PANEL: '#18232d', METAL: '#344653', CYAN: '#48dde0', LIGHT: '#d5dee3',
  RED: '#d94141', YELLOW: '#e5b544', PURPLE: '#a46ad9',
  DIM: '#8fa3b0', FAINT: '#5f7484', COAT: '#e9eef2'
};

/* ---------- 환경 판별 & 설정 ---------- */
var HAS_TOUCH = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
var IS_MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(navigator.userAgent);
var IS_MOBILE = HAS_TOUCH && IS_MOBILE_UA;   // 모바일/PC 구분: 터치 지원 + 모바일 UA
var TOUCH_UI = HAS_TOUCH;                    // 터치 가능 기기(태블릿 포함)는 모바일 레이아웃 사용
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

/* ---------- 픽셀 텍스처 & 타이포그래피 헬퍼 ---------- */
/* 픽셀 그리드(문자 배열) → 캔버스 텍스처. px = 아트 픽셀 1칸의 월드 크기. */
function pixelTexture(scene, key, px, rows, pal, opts) {
  opts = opts || {};
  var h = rows.length, w = 0, y, x;
  for (y = 0; y < h; y++) w = Math.max(w, rows[y].length);
  var tex = scene.textures.createCanvas(key, w * px, h * px);
  var ctx = tex.getContext();
  var shiftFrom = opts.legShiftFrom != null ? opts.legShiftFrom : h;
  var shift = opts.legShift || 0;
  for (y = 0; y < h; y++) {
    var ox = (y >= shiftFrom) ? shift : 0;
    for (x = 0; x < rows[y].length; x++) {
      var c = rows[y][x];
      if (c === '.' || c === ' ') continue;
      ctx.fillStyle = pal[c] || '#ff00ff';
      ctx.fillRect((x + ox) * px, y * px, px, px);
    }
  }
  tex.refresh();
  return tex;
}

/* 픽셀 느낌의 제목용 텍스트: 작은 캔버스에 렌더 후 NEAREST로 확대(외부 폰트 없이 픽셀 타이포 구현).
 * 제목/중요 라벨에 사용. 본문·설명은 일반 텍스트(산세리프)를 쓴다. */
var pixUid = 0;
function pixHeading(scene, x, y, str, sizePx, opts) {
  opts = opts || {};
  var scale = opts.pixelScale || 3;
  var fs = Math.max(5, Math.round(sizePx / scale));
  var key = 'pixh_' + (pixUid++) + '_' + str.length;
  var measure = document.createElement('canvas').getContext('2d');
  var font = (opts.bold === false ? '' : 'bold ') + fs + 'px "Noto Sans KR", "Apple SD Gothic Neo", sans-serif';
  measure.font = font;
  var ls = opts.spacing || 0;
  var total = 2;
  for (var i = 0; i < str.length; i++) total += measure.measureText(str[i]).width + ls;
  var tw = Math.ceil(total), th = Math.ceil(fs * 1.4);
  if (!scene.textures.exists(key)) scene.textures.createCanvas(key, Math.max(1, tw), Math.max(1, th));
  var tex = scene.textures.get(key);
  var ctx = tex.getContext();
  ctx.clearRect(0, 0, tw, th);
  ctx.font = font;
  ctx.textBaseline = 'top';
  ctx.fillStyle = opts.color || CSS.LIGHT;
  var cx = 1;
  for (var j = 0; j < str.length; j++) {
    ctx.fillText(str[j], cx, Math.round(fs * 0.16));
    cx += ctx.measureText(str[j]).width + ls;
  }
  tex.refresh();
  var img = scene.add.image(x, y, key);
  img.setScale(scale).setDepth(opts.depth != null ? opts.depth : 2);
  img.once('destroy', function () { if (scene.textures.exists(key)) scene.textures.remove(key); });
  return img;
}

/* ---------- 텍스처 생성 (픽셀 아트) ---------- */
var ART = {
  /* 플레이어: 검은 실루엣 + 흰 후드 롱코트 (16x18, px=2) */
  playerDown: [
    '......LLLL......',
    '.....LWWWWL.....',
    '....LLWWWWLL....',
    '...LLWWWWWWLL...',
    '..LLLWWDDWWLLL..',
    '..LLWWDDDDWWLL..',
    '..LLWDCCCCDWLL..',
    '..LLWWDDDDWWLL..',
    '..LLLWWDDWWLLL..',
    '.LLLLLLWWLLLLLL.',
    '.LLMMMLLLLMMMLL.',
    '.LLM.LLLLLL.MLL.',
    '.LLM.LMMMML.MLL.',
    '.LL..LLMMML..LL.',
    '.KK..LLLLLL..KK.',
    '.....LLMMML.....',
    '.....DK..KD.....',
    '.....DD..DD.....'
  ],
  playerUp: [
    '......LLLL......',
    '.....LWWWWL.....',
    '....LLWWWWLL....',
    '...LLWWWWWWLL...',
    '..LLLWWWWWWLLL..',
    '..LLWWWWWWWWLL..',
    '..LLWWWMMWWWLL..',
    '..LLWWMMMMWWLL..',
    '..LLLWWMMWWLLL..',
    '.LLLLLLWWLLLLLL.',
    '.LLMMMLLLLMMMLL.',
    '.LLM.LLLLLL.MLL.',
    '.LLM.LMMMML.MLL.',
    '.LL..LLMMML..LL.',
    '.KK..LLLLLL..KK.',
    '.....LLMMML.....',
    '.....DK..KD.....',
    '.....DD..DD.....'
  ],
  playerSide: [
    '......LLLL......',
    '.....LWWWWL.....',
    '....LLWWWWLL....',
    '...LLWWWWWWLL...',
    '...LLWWWDDWWL...',
    '...LLWWDDDDWW...',
    '...LLWDDCCDDW...',
    '...LLWWDDDDWW...',
    '...LLLWWDDWWL...',
    '....LLLLWWLLL...',
    '..LLLLLLLLLLL...',
    '.LLMMMMLLLLLL...',
    '.LM..LLLLLLL....',
    '.LM..LLMMMLL....',
    '.K...LLLLLL.K...',
    '.....LLMMML.....',
    '......DKKD......',
    '......DD.DD.....'
  ],
  /* 인간 적: 보안 요원 — 어두운 유니폼 + 붉은 바이저/견장 (14x16, px=2) */
  humDown: [
    '....PPPPPP....',
    '...PPPPPPPP...',
    '...PKKKKKKP...',
    '...PKRRRRKP...',
    '...PKKKKKKP...',
    '..PPPKKKKPPP..',
    '.PPPPPPPPPPPP.',
    '.PRRPPPPPPRRP.',
    '.PP.PPPPPP.PP.',
    '.PP.PQPPQP.PP.',
    '.KK.PPPPPP.KK.',
    '....PPQQQP....',
    '....PKKKKP....',
    '....PP..PP....',
    '....KK..KK....',
    '....KK..KK....'
  ],
  humUp: [
    '....PPPPPP....',
    '...PPPPPPPP...',
    '...PKKKKKKP...',
    '...PKKKKKKP...',
    '...PKKKrrKKP...',
    '..PPPKKKKPPP..',
    '.PPPPPPPPPPPP.',
    '.PRRPPPPPPRRP.',
    '.PP.PPPPPP.PP.',
    '.PP.PPPPPP.PP.',
    '.KK.PPPPPP.KK.',
    '....PPQQQP....',
    '....PKKKKP....',
    '....PP..PP....',
    '....KK..KK....',
    '....KK..KK....'
  ],
  humSide: [
    '....PPPPPP....',
    '...PPPPPPPP...',
    '...PPKKKKPP...',
    '...PPKRRKPP...',
    '...PPKKKKPP...',
    '..PPPKKKKPPP..',
    '..PPPPPPPPPP..',
    '..PRPPPPPPPP..',
    '..PP.PPPP.PP..',
    '..PP.PPPP.PP..',
    '..KK.PPPP.KK..',
    '....PPPPP.....',
    '....PKKKP.....',
    '....PP.PP.....',
    '....KK.KK.....',
    '....KK.KK.....'
  ],
  /* 기계 적: 감시 드론 — 노란 섀시 + 회전 블레이드 2프레임 (16x12, px=2) */
  mech0: [
    '..yy........yy..',
    '.yYYy......yYYy.',
    '..yy........yy..',
    '.....YYYYYY.....',
    '....YYYYYYYY....',
    '..K.YYKKKKYY.K..',
    '..K.YKWWWWKY.K..',
    '....YYYYYYYY....',
    '.....YYYYYY.....',
    '......K..K......',
    '.....K....K.....',
    '................'
  ],
  mech1: [
    '...y........y...',
    '..yYYy....yYYy..',
    '...y........y...',
    '.....YYYYYY.....',
    '....YYYYYYYY....',
    '..K.YYKKKKYY.K..',
    '..K.YKWWWWKY.K..',
    '....YYYYYYYY....',
    '.....YYYYYY.....',
    '......K..K......',
    '.....K....K.....',
    '................'
  ],
  /* 특수 적: 실험체 — 보라 변이체 (18x16, px=2) */
  spec: [
    '......GGGGGG......',
    '....GGGGGGGGGG....',
    '...GGGggGGGGGGG...',
    '..GGGGggGGGGGGG...',
    '..GGGGGGGGGggGG...',
    '.GGGggGGGGGGGGGG..',
    '.GGGGGGGGggGGGGG..',
    '.GGGGGGGGGGGGGGG..',
    '..GGGggGGGGGGGGG..',
    '..GGGGGGGGGggGG...',
    '...GGGGGGGGGGG....',
    '....GG.GGGG.GG....',
    '...GG..GGGG..GG...',
    '..GG....GG....GG..',
    '.GG......gg.....G.',
    '........gg........'
  ],
  /* 충격파 탄: 시안 에너지 다이아 (12x12, px=1... 월드 12px) */
  proj: [
    '.....CC.....',
    '....CWWC....',
    '...CWWWWC...',
    '..CWWWWWWC..',
    '.CWWWWWWWWC.',
    'CWWWWWWWWWWC',
    '.CWWWWWWWWC.',
    '..CWWWWWWC..',
    '...CWWWWC...',
    '....CWWC....',
    '.....CC.....',
    '............'
  ],
  /* HUD 하트 (9x8, px=2) */
  heart: [
    '.KK...KK.',
    'KRRK.KRRK',
    'KRWRRRRRK',
    'KRRRRRRRK',
    '.KRRRRRK.',
    '..KRRRK..',
    '...KRK...',
    '....K....'
  ],
  heartEmpty: [
    '.KK...KK.',
    'KssK.KssK',
    'Ks.sss.sK',
    'Ks.sss.sK',
    '.Ks.ss.K.',
    '..Ks..K..',
    '...K.....',
    '.........'
  ],
  /* 어빌리티 아이콘: 시안 번개 (8x10, px=2) */
  bolt: [
    '...CC...',
    '..CCC...',
    '.CCC....',
    '.CCCCC..',
    '...CCC..',
    '..CCC...',
    '..CC....',
    '.CC.....',
    '.C......',
    '........'
  ],
  /* 비상등 비콘 (10x10, px=2) */
  beacon: [
    '....rr....',
    '..rrRRrr..',
    '.rRRRRRRr.',
    '.rRRWWRRr.',
    'rRRWWWWRRr',
    'rRRWWWWRRr',
    '.rRRWWRRr.',
    '.rRRRRRRr.',
    '..rrRRrr..',
    '....rr....'
  ]
};
var ART_PAL = {
  'L': '#d5dee3', 'M': '#a9bac4', 'K': '#11161d', 'D': '#05080c', 'C': '#48dde0', 'W': '#eef4f7',
  'P': '#2a3644', 'Q': '#1d2733', 'R': '#d94141', 'r': '#8f2b2b',
  'Y': '#e5b544', 'y': '#a67e22', 'G': '#a46ad9', 'g': '#5e3685',
  'S': '#344653', 's': '#232f3a', 'T': '#42576a'
};

class BootScene extends Phaser.Scene {
  constructor() { super('boot'); }
  create() {
    var i;
    // 공용 파티클 도트: 픽셀 조각(사각형)
    var dot = this.textures.createCanvas('dot', 6, 6);
    dot.getContext().fillStyle = '#ffffff';
    dot.getContext().fillRect(0, 0, 6, 6);
    dot.refresh();
    // 폭발 코어 플래시
    var flash = this.textures.createCanvas('flashTex', 32, 32);
    var fctx = flash.getContext();
    fctx.fillStyle = '#48dde0'; fctx.globalAlpha = 0.35; fctx.fillRect(2, 2, 28, 28);
    fctx.globalAlpha = 1; fctx.fillStyle = '#d5dee3'; fctx.fillRect(9, 9, 14, 14);
    fctx.fillStyle = '#ffffff'; fctx.fillRect(12, 12, 8, 8);
    flash.refresh();
    // 충격파 링: 계단식 픽셀 원(64x64, r=27)
    var ring = this.textures.createCanvas('ring', 64, 64);
    var rctx = ring.getContext();
    for (i = 0; i < 72; i++) {
      var a = (i / 72) * Math.PI * 2;
      var rx = Math.round(30 + Math.cos(a) * 27), ry = Math.round(30 + Math.sin(a) * 27);
      rctx.fillStyle = '#eef4f7';
      rctx.fillRect(rx - 2, ry - 2, 4, 4);
      rctx.fillStyle = '#48dde0';
      rctx.fillRect(Math.round(30 + Math.cos(a) * 23) - 1, Math.round(30 + Math.sin(a) * 23) - 1, 2, 2);
    }
    ring.refresh();
    // 픽셀 캐릭터 프레임 (.walk = 다리 1px 교차 프레임)
    var leg = { legShiftFrom: 16 };
    var legE = { legShiftFrom: 14 };
    pixelTexture(this, 'player_down0', 2, ART.playerDown, ART_PAL, leg);
    pixelTexture(this, 'player_down1', 2, ART.playerDown, ART_PAL, { legShiftFrom: 16, legShift: 1 });
    pixelTexture(this, 'player_up0', 2, ART.playerUp, ART_PAL, leg);
    pixelTexture(this, 'player_up1', 2, ART.playerUp, ART_PAL, { legShiftFrom: 16, legShift: 1 });
    pixelTexture(this, 'player_side0', 2, ART.playerSide, ART_PAL, leg);
    pixelTexture(this, 'player_side1', 2, ART.playerSide, ART_PAL, { legShiftFrom: 16, legShift: 1 });
    pixelTexture(this, 'hum_down0', 2, ART.humDown, ART_PAL, legE);
    pixelTexture(this, 'hum_down1', 2, ART.humDown, ART_PAL, { legShiftFrom: 14, legShift: 1 });
    pixelTexture(this, 'hum_up0', 2, ART.humUp, ART_PAL, legE);
    pixelTexture(this, 'hum_up1', 2, ART.humUp, ART_PAL, { legShiftFrom: 14, legShift: 1 });
    pixelTexture(this, 'hum_side0', 2, ART.humSide, ART_PAL, legE);
    pixelTexture(this, 'hum_side1', 2, ART.humSide, ART_PAL, { legShiftFrom: 14, legShift: 1 });
    pixelTexture(this, 'mech0', 2, ART.mech0, ART_PAL);
    pixelTexture(this, 'mech1', 2, ART.mech1, ART_PAL);
    pixelTexture(this, 'spec0', 2, ART.spec, ART_PAL);
    pixelTexture(this, 'projTex', 1, ART.proj, ART_PAL);
    pixelTexture(this, 'heartTex', 2, ART.heart, ART_PAL);
    pixelTexture(this, 'heartEmptyTex', 2, ART.heartEmpty, ART_PAL);
    pixelTexture(this, 'boltTex', 2, ART.bolt, ART_PAL);
    pixelTexture(this, 'beaconTex', 2, ART.beacon, ART_PAL);
    this.makeFloor();
    this.makeWalls();
    this.makeGlows();
    this.makeDecor();
    this.makeProps();
    this.scene.start('title');
  }
  /* 바닥: 다크 블루그레이 금속 플레이트 4매(48px) 타일, 솔기/리벳/그레이트 변형 */
  makeFloor() {
    var tex = this.textures.createCanvas('floorTex', 96, 96);
    var ctx = tex.getContext();
    var px, py;
    for (py = 0; py < 2; py++) for (px = 0; px < 2; px++) {
      var ox = px * 48, oy = py * 48;
      ctx.fillStyle = '#111922';
      ctx.fillRect(ox, oy, 48, 48);
      var v = (px + py * 2) % 4;
      if (v === 1) {
        ctx.fillStyle = '#0c1219';
        for (var g = 4; g < 44; g += 6) ctx.fillRect(ox + 6, oy + g, 36, 1);
      } else if (v === 2) {
        ctx.fillStyle = '#0d141c';
        ctx.fillRect(ox + 8, oy + 20, 18, 12);
        ctx.fillRect(ox + 26, oy + 14, 10, 8);
      } else if (v === 3) {
        ctx.fillStyle = '#1b2632';
        ctx.fillRect(ox + 24, oy + 4, 1, 40);
        ctx.fillStyle = '#223040';
        ctx.fillRect(ox + 6, oy + 6, 2, 2);
        ctx.fillRect(ox + 40, oy + 6, 2, 2);
        ctx.fillRect(ox + 6, oy + 40, 2, 2);
        ctx.fillRect(ox + 40, oy + 40, 2, 2);
      }
      ctx.fillStyle = '#090d12';
      ctx.fillRect(ox, oy, 48, 1);
      ctx.fillRect(ox, oy, 1, 48);
    }
    tex.refresh();
  }
  /* 벽: 블루그레이 금속 패널 — 가로/세로 벽 각각 타일 */
  makeWalls() {
    var mk = function (key, w, h, horiz) {
      var tex = this.textures.createCanvas(key, w, h);
      var ctx = tex.getContext();
      ctx.fillStyle = '#344653';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#2a3947';
      if (horiz) { ctx.fillRect(0, 12, w, 2); ctx.fillRect(0, 27, w, 2); }
      else { ctx.fillRect(12, 0, 2, h); ctx.fillRect(27, 0, 2, h); }
      ctx.fillStyle = '#1d2733';
      var b;
      for (b = 8; b < w; b += 32) {
        if (horiz) { ctx.fillRect(b, 6, 2, 2); ctx.fillRect(b, h - 8, 2, 2); }
        else { ctx.fillRect(6, b, 2, 2); ctx.fillRect(w - 8, b, 2, 2); }
      }
      for (var s = 16; s < (horiz ? w : h); s += 96) {
        ctx.fillStyle = '#141c26';
        if (horiz) { for (var v2 = 14; v2 < 28; v2 += 4) ctx.fillRect(s, v2, 12, 1); }
        else { for (var h2 = 14; h2 < 28; h2 += 4) ctx.fillRect(h2, s, 1, 12); }
      }
      ctx.fillStyle = '#465a6a';
      if (horiz) ctx.fillRect(0, 0, w, 2); else ctx.fillRect(0, 0, 2, h);
      ctx.fillStyle = '#1a232d';
      if (horiz) ctx.fillRect(0, h - 3, w, 3); else ctx.fillRect(w - 3, 0, 3, h);
      tex.refresh();
    };
    mk.call(this, 'wallTexH', 96, WALL, true);
    mk.call(this, 'wallTexV', WALL, 96, false);
  }
  /* 글로우: 픽셀 계단식 원형 광원 (시안 장비광 / 비상 red) */
  makeGlows() {
    var mk = function (key, rgb) {
      var tex = this.textures.createCanvas(key, 64, 64);
      var ctx = tex.getContext();
      var r;
      for (r = 30; r >= 4; r -= 3) {
        ctx.globalAlpha = Math.pow((30 - r) / 26, 1.6) * 0.9 + 0.08;
        ctx.fillStyle = rgb;
        ctx.fillRect(32 - r, 32 - r, r * 2, r * 2);
      }
      ctx.globalAlpha = 1;
      tex.refresh();
    };
    mk.call(this, 'cyanGlow', '#48dde0');
    mk.call(this, 'redGlow', '#d94141');
  }
  /* 파괴된 연구시설 장식: 균열, 잔해, 화학액 웅덩이, 붕괴 장비 */
  makeDecor() {
    var rng = new Phaser.Math.RandomDataGenerator(['sweep-decor']);
    var mk = function (key, w, h, draw) {
      var tex = this.textures.createCanvas(key, w, h);
      var ctx = tex.getContext();
      draw(ctx, rng);
      tex.refresh();
    };
    mk.call(this, 'crackTex', 28, 28, function (ctx, r) {
      ctx.fillStyle = '#06090e';
      for (var c = 0; c < 3; c++) {
        var x = r.between(4, 22), y = r.between(4, 22);
        for (var s = 0; s < r.between(8, 18); s++) {
          ctx.fillRect(x, y, 1, 1);
          x = Phaser.Math.Clamp(x + r.between(-1, 1), 0, 27);
          y = Phaser.Math.Clamp(y + r.between(-1, 1), 0, 27);
        }
      }
    });
    mk.call(this, 'debrisTex', 18, 12, function (ctx, r) {
      var cols = ['#232f3a', '#344653', '#11161d', '#1d2733'];
      for (var i = 0; i < 14; i++) {
        ctx.fillStyle = cols[r.between(0, 3)];
        ctx.fillRect(r.between(0, 16), r.between(0, 10), r.between(1, 2), r.between(1, 2));
      }
    });
    mk.call(this, 'spillTex', 22, 14, function (ctx, r) {
      ctx.fillStyle = '#134149';
      ctx.fillRect(2, 4, 16, 8);
      ctx.fillRect(5, 2, 10, 10);
      ctx.fillStyle = '#1b5a60';
      for (var i = 0; i < 8; i++) ctx.fillRect(r.between(3, 17), r.between(3, 10), 2, 1);
      ctx.fillStyle = '#48dde0';
      ctx.fillRect(r.between(4, 16), r.between(4, 9), 1, 1);
    });
    mk.call(this, 'unitTex', 26, 20, function (ctx) {
      ctx.fillStyle = '#1d2733';
      ctx.fillRect(2, 6, 22, 12);
      ctx.fillStyle = '#0f161e';
      ctx.fillRect(4, 8, 8, 8);
      ctx.fillStyle = '#344653';
      ctx.fillRect(16, 8, 6, 3);
      ctx.fillStyle = '#48dde0';
      ctx.globalAlpha = 0.5;
      ctx.fillRect(18, 14, 2, 2);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#090d12';
      ctx.fillRect(2, 16, 22, 2);
    });
  }
  /* 인터랙티브 기물: 밀리는 상자 / (파괴 가능한) 실험 장비 캡슐 */
  makeProps() {
    var crate = this.textures.createCanvas('crateTex', 24, 24);
    var c = crate.getContext();
    c.fillStyle = '#232f3a'; c.fillRect(0, 0, 24, 24);
    c.fillStyle = '#344653'; c.fillRect(2, 2, 20, 20);
    c.fillStyle = '#42576a'; c.fillRect(2, 2, 20, 2); c.fillRect(2, 2, 2, 20);
    c.fillStyle = '#2a3947'; c.fillRect(4, 11, 16, 2); c.fillRect(11, 4, 2, 16);
    c.fillStyle = '#1d2733';
    c.fillRect(4, 4, 2, 2); c.fillRect(18, 4, 2, 2); c.fillRect(4, 18, 2, 2); c.fillRect(18, 18, 2, 2);
    crate.refresh();
    var eq = this.textures.createCanvas('equipTex', 20, 30);
    var e = eq.getContext();
    e.fillStyle = '#1d2733'; e.fillRect(0, 0, 20, 30);
    e.fillStyle = '#2a3644'; e.fillRect(2, 4, 16, 22);
    e.fillStyle = '#e5b544';
    e.fillRect(2, 1, 3, 2); e.fillRect(8, 1, 3, 2); e.fillRect(14, 1, 3, 2);
    e.fillStyle = '#11161d'; e.fillRect(5, 10, 10, 8);
    e.fillStyle = '#48dde0'; e.fillRect(7, 12, 6, 4);
    e.fillStyle = '#0f161e'; e.fillRect(2, 27, 16, 2);
    eq.refresh();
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
    var top = Math.max(64 * DPR, h * 0.17);

    // 배경: 폐기된 연구시설 바닥 + 어둠 + 시설 잔해
    var floor = this.add.tileSprite(0, 0, w, h, 'floorTex').setOrigin(0).setAlpha(0.55).setDepth(-3);
    this.ui.push(floor);
    var shade = this.add.rectangle(cx, h / 2, w, h, PAL.VOID, 0.55).setDepth(-2);
    this.ui.push(shade);
    var debris = this.add.image(w * 0.16, h * 0.72, 'unitTex').setScale(2.4 * us).setAlpha(0.5).setDepth(-1);
    var debris2 = this.add.image(w * 0.86, h * 0.3, 'crateTex').setScale(2 * us).setAlpha(0.4).setDepth(-1);
    var debris3 = this.add.image(w * 0.78, h * 0.82, 'debrisTex').setScale(2 * us).setAlpha(0.45).setDepth(-1);
    var spill = this.add.image(w * 0.24, h * 0.34, 'spillTex').setScale(2 * us).setAlpha(0.5).setDepth(-1);
    this.ui.push(debris, debris2, debris3, spill);
    // 비네팅 (가장자리로 갈수록 어둡게)
    this.drawVignette(w, h);
    // 로고 뒤 은은한 시안 링
    var halo = this.add.image(cx, top + 8 * us, 'ring').setTint(PAL.CYAN).setAlpha(0.14).setScale(3.4 * us).setDepth(0);
    this.tweens.add({ targets: halo, scale: 4.1 * us, alpha: 0.06, duration: 2600, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    this.ui.push(halo);

    var eyebrow = this.add.text(cx, top - 44 * us, 'ABANDONED RESEARCH FACILITY', {
      fontSize: Math.round(11 * us) + 'px', color: CSS.FAINT, letterSpacing: 4, resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(2);
    var logo = pixHeading(this, cx, top + 8 * us, 'PROJECT SWEEP', 50 * us, { color: CSS.COAT, depth: 2, spacing: 1 });
    var underline = this.add.rectangle(cx, top + 38 * us, Math.min(300 * us, w - 60 * DPR), 2 * DPR, PAL.CYAN, 0.7).setDepth(2);
    var subtitle = this.add.text(cx, top + 62 * us, '충격파로 적을 밀어내고, 연쇄 충돌을 일으켜라', {
      fontSize: Math.round(15 * us) + 'px', color: CSS.DIM, resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(2);
    this.ui.push(eyebrow, logo, underline, subtitle);

    var best = getBestWave();
    if (best > 0) {
      this.ui.push(this.add.text(cx, top + 102 * us, 'BEST  /  ' + best + '  WAVE', {
        fontSize: Math.round(13 * us) + 'px', color: CSS.CYAN, letterSpacing: 2, resolution: RES_TEXT
      }).setOrigin(0.5).setDepth(2));
    }
    this.makeButton(cx, top + 184 * us, '일반 모드     ·     HP 3', () => this.scene.start('main', { hardcore: false }));
    this.makeButton(cx, top + 254 * us, '하드코어     ·     HP 1', () => this.scene.start('main', { hardcore: true }));

    var hint = TOUCH_UI
      ? '왼쪽 드래그: 이동     /     오른쪽 드래그: 조준\n손을 떼면 충격파 발사'
      : 'WASD: 이동     /     마우스: 조준\n클릭 홀드: 차징     ·     놓기: 발사     ·     F: 전체화면';
    this.ui.push(this.add.text(cx, top + 330 * us, hint, {
      fontSize: Math.round(13 * us) + 'px', color: CSS.FAINT, align: 'center',
      lineSpacing: 7, wordWrap: { width: w - 48 * DPR }, resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(2));
    this.ui.push(this.add.text(16 * DPR, h - 12 * DPR, 'v1.0', {
      fontSize: Math.round(11 * DPR) + 'px', color: '#3d4c59', resolution: RES_TEXT
    }).setOrigin(0, 1).setDepth(2));

    var gearBg = this.add.rectangle(w - 38 * DPR, 38 * DPR, 40 * DPR, 40 * DPR, PAL.PANEL)
      .setStrokeStyle(DPR, PAL.METAL, 1).setDepth(310).setInteractive({ useHandCursor: true });
    var gear = this.add.text(w - 38 * DPR, 38 * DPR, '≡', {
      fontSize: Math.round(23 * DPR) + 'px', color: CSS.LIGHT, resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(311);
    gearBg.on('pointerdown', () => { this.settingsOpen = !this.settingsOpen; this.layout(); });
    this.ui.push(gearBg, gear);
    if (this.settingsOpen) this.drawSettings();
  }
  drawVignette(w, h) {
    var g = this.add.graphics().setDepth(1);
    g.fillGradientStyle(PAL.VOID, PAL.VOID, PAL.VOID, PAL.VOID, 0.55, 0.55, 0, 0);
    g.fillRect(0, 0, w, h * 0.22);
    g.fillGradientStyle(PAL.VOID, PAL.VOID, PAL.VOID, PAL.VOID, 0, 0, 0.6, 0.6);
    g.fillRect(0, h * 0.76, w, h * 0.24);
    g.fillGradientStyle(PAL.VOID, PAL.VOID, PAL.VOID, PAL.VOID, 0.5, 0, 0.5, 0);
    g.fillRect(0, 0, w * 0.16, h);
    g.fillGradientStyle(PAL.VOID, PAL.VOID, PAL.VOID, PAL.VOID, 0, 0.5, 0, 0.5);
    g.fillRect(w * 0.84, 0, w * 0.16, h);
    this.ui.push(g);
  }
  drawSettings() {
    var w = this.scale.width, h = this.scale.height, cx = w / 2, cy = h / 2; // 버퍼(디바이스) 픽셀 기준
    var us = this.us;
    var pw = Math.min(420 * us, w - 32 * DPR), ph = Math.min(440 * us, h - 48 * DPR);
    var bg = this.add.rectangle(cx, cy, w, h, PAL.VOID, 0.78).setDepth(300).setInteractive();
    var pg = this.add.graphics().setDepth(301);
    pg.fillStyle(0x121b24, 1);
    pg.fillRect(cx - pw / 2, cy - ph / 2, pw, ph);
    pg.lineStyle(DPR, PAL.METAL, 1);
    pg.strokeRect(cx - pw / 2, cy - ph / 2, pw, ph);
    pg.fillStyle(PAL.CYAN, 0.85);
    pg.fillRect(cx - pw / 2, cy - ph / 2, 3 * DPR, ph);
    this.ui.push(bg, pg);
    this.ui.push(pixHeading(this, cx, cy - ph / 2 + 34 * us, '설정', 22 * us, { depth: 302, color: CSS.COAT }));
    var self = this;
    var y = cy - ph / 2 + 82 * us;
    var rowH = 43 * us;
    var mkRow = (label, value, cb, on) => {
      var r = self.add.graphics().setDepth(302);
      var rx = cx - pw / 2 + 20 * us, rw = pw - 40 * us;
      r.fillStyle(0x0f1720, 1);
      r.fillRect(rx, y - rowH / 2, rw, rowH);
      r.lineStyle(DPR, on ? PAL.CYAN : 0x24303c, on ? 0.7 : 1);
      r.strokeRect(rx, y - rowH / 2, rw, rowH);
      var tx = self.add.text(rx + 13 * us, y, label, {
        fontSize: Math.round(15 * us) + 'px', color: CSS.LIGHT, resolution: RES_TEXT
      }).setOrigin(0, 0.5).setDepth(303);
      var vx = self.add.text(rx + rw - 13 * us, y, value, {
        fontSize: Math.round(14 * us) + 'px', color: on ? CSS.CYAN : CSS.DIM, resolution: RES_TEXT
      }).setOrigin(1, 0.5).setDepth(303);
      var hit = self.add.rectangle(cx, y, rw, rowH).setInteractive({ useHandCursor: true }).setAlpha(0.001).setDepth(304);
      hit.on('pointerdown', () => { cb(); self.layout(); });
      self.ui.push(r, tx, vx, hit);
      y += rowH + 8 * us;
    };
    var c = Settings.cfg;
    mkRow('화면 흔들림', c.shake ? '켜짐' : '끔', () => Settings.toggle('shake'), c.shake);
    mkRow('히트스톱', c.hitstop ? '켜짐' : '끔', () => Settings.toggle('hitstop'), c.hitstop);
    mkRow('진동', c.vibe ? '켜짐' : '끔', () => Settings.toggle('vibe'), c.vibe);
    mkRow('전체화면', '전환', () => toggleFullscreen(self), false);
    mkRow('최고 기록', '초기화', () => clearBestWave(), false);
    mkRow('설정 닫기', '닫기', () => { self.settingsOpen = false; }, false);
    var dev = IS_MOBILE ? '모바일 · 터치 조작' : (TOUCH_UI ? '터치 지원 기기' : 'PC · 키보드 / 마우스');
    this.ui.push(this.add.text(cx, cy + ph / 2 - 20 * us, dev, {
      fontSize: Math.round(11 * us) + 'px', color: CSS.FAINT, resolution: RES_TEXT
    }).setOrigin(0.5).setDepth(302));
  }
  makeButton(x, y, label, cb) {
    var us = this.us;
    var bw = Math.min(340 * us, this.scale.width - 48 * DPR), bh = 54 * us;
    var g = this.add.graphics().setDepth(2);
    var draw = (hot) => {
      g.clear();
      g.fillStyle(hot ? 0x1d2b37 : PAL.PANEL, 1);
      g.fillRect(x - bw / 2, y - bh / 2, bw, bh);
      g.lineStyle(DPR, hot ? PAL.CYAN : PAL.METAL, hot ? 0.95 : 1);
      g.strokeRect(x - bw / 2, y - bh / 2, bw, bh);
      g.fillStyle(PAL.CYAN, hot ? 0.9 : 0.45);
      g.fillRect(x - bw / 2, y - bh / 2, 3 * DPR, bh);
    };
    draw(false);
    var tx = this.add.text(x, y, label, {
      fontSize: Math.round(17 * us) + 'px', color: CSS.COAT, resolution: RES_TEXT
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
    // 월드 카메라(메인): zoom = DPR → 시야 배율 유지, 버퍼 해상도로 선명하게
    var cam = this.cameras.main;
    cam.setBounds(0, 0, WORLD_W, WORLD_H);
    cam.setBackgroundColor('#090d12');
    cam.setZoom(DPR);
    // UI 카메라: 확대 없음. 카메라 목록에서 마지막이라 월드 위에 렌더링됨.
    this.uiCam = this.cameras.add();
    this.us = uiScale(this.scale.width / DPR, this.scale.height / DPR) * DPR;
    this.stickR = 60 * this.us;

    // 배경: 폐기된 연구시설 (바닥 + 벽 + 장식 + 조명)
    this.buildEnvironment();
    // 인터랙티브 기물 (충격파에 물리 반응)
    this.buildProps();

    // 플레이어: 검은 실루엣 + 흰 후드 롱코트
    this.player = this.markWorld(this.physics.add.sprite(600, 500, 'player_down0'));
    this.player.body.setCircle(13, 3, 5);
    this.player.setCollideWorldBounds(true);
    this.player.setDepth(10);
    this.player.face = 'down';
    this.player.animT = 0;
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
    // 가상 조이스틱 시각화 (터치 기기) — 시안/라이트 그레이 아이덴티티
    var mkStick = (color) => {
      var sc = this.us;
      var base = this.markUi(this.add.circle(0, 0, 56, PAL.PANEL, 0.38)).setStrokeStyle(2 * DPR, color, 0.55).setScale(sc).setScrollFactor(0).setDepth(95).setVisible(false);
      var thumb = this.markUi(this.add.circle(0, 0, 24, color, 0.45)).setScale(sc).setScrollFactor(0).setDepth(96).setVisible(false);
      return { base: base, thumb: thumb };
    };
    this.stickMove = mkStick(0xa9bac4);
    this.stickAim = mkStick(PAL.CYAN);
    // 모바일: 어빌리티 버튼 (우하단, 시각 앵커 — 실제 입력은 오른쪽 화면 터치 전체)
    if (TOUCH_UI) this.buildAbilityButton();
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
    this.physics.add.collider(this.props, this.enemies, this.onPropEnemy, this.processPropCollision, this);
    this.physics.add.collider(this.props, this.props);
    this.physics.add.collider(this.player, this.props);
    world.on('worldbounds', this.onWorldBounds, this);

    // 파티클 (공용 이미터): 시안 에너지 / 적 카테고리 색 / 먼지 / 금속 파편
    var mkFx = (tint, blend) => this.markWorld(this.add.particles(0, 0, 'dot', {
      speed: { min: 60, max: 340 }, lifespan: { min: 180, max: 420 },
      scale: { start: 0.7, end: 0 }, blendMode: blend || 'ADD', tint: tint, emitting: false
    })).setDepth(20);
    this.fx = {
      cyan: mkFx(PAL.CYAN),
      red: mkFx(PAL.RED),
      yellow: mkFx(PAL.YELLOW),
      purple: mkFx(PAL.PURPLE),
      spark: mkFx(0xa9bac4)
    };
    this.dustFx = this.markWorld(this.add.particles(0, 0, 'dot', {
      speed: { min: 20, max: 130 }, lifespan: { min: 320, max: 780 },
      scale: { start: 0.9, end: 0 }, alpha: { start: 0.42, end: 0 },
      blendMode: 'NORMAL', tint: 0x5d6f7d, emitting: false
    })).setDepth(19);
    // 잔상 전용 이미터(프레임마다 오브젝트를 만들지 않고 재사용)
    this.trailFx = this.markWorld(this.add.particles(0, 0, 'dot', {
      lifespan: 250, speed: 0, scale: { start: 0.5, end: 0.1 }, alpha: { start: 0.35, end: 0 },
      blendMode: 'ADD', tint: PAL.CYAN, emitting: false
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
    this.heartImgs = [];
    this._hpShown = -1;
    this._maxShown = -1;

    this.buildHud();
    this.startWave();
  }

  /* ---------- 환경 구축 ---------- */
  buildEnvironment() {
    // 바닥: 금속 플레이트 타일
    var floor = this.markWorld(this.add.tileSprite(0, 0, WORLD_W, WORLD_H, 'floorTex').setOrigin(0)).setDepth(-2);
    // 벽: 금속 패널 + 외곽 블랙 테두리
    var wallG = this.markWorld(this.add.graphics()).setDepth(0);
    wallG.fillStyle(PAL.VOID, 1);
    wallG.fillRect(0, 0, WORLD_W, WALL);
    wallG.fillRect(0, WORLD_H - WALL, WORLD_W, WALL);
    wallG.fillRect(0, 0, WALL, WORLD_H);
    wallG.fillRect(WORLD_W - WALL, 0, WALL, WORLD_H);
    var topW = this.markWorld(this.add.tileSprite(WALL, 0, WORLD_W - WALL * 2, WALL, 'wallTexH').setOrigin(0));
    var botW = this.markWorld(this.add.tileSprite(WALL, WORLD_H - WALL, WORLD_W - WALL * 2, WALL, 'wallTexH').setOrigin(0));
    var leftW = this.markWorld(this.add.tileSprite(0, WALL, WALL, WORLD_H - WALL * 2, 'wallTexV').setOrigin(0));
    var rightW = this.markWorld(this.add.tileSprite(WORLD_W - WALL, WALL, WALL, WORLD_H - WALL * 2, 'wallTexV').setOrigin(0));
    // 벽 안쪽 시안 조명 라인 (선택 장비의 잔광)
    var strip = this.markWorld(this.add.graphics()).setDepth(0);
    strip.fillStyle(PAL.CYAN, 0.30);
    strip.fillRect(WALL, WALL, WORLD_W - WALL * 2, 2);
    strip.fillRect(WALL, WORLD_H - WALL - 2, WORLD_W - WALL * 2, 2);
    strip.fillRect(WALL, WALL, 2, WORLD_H - WALL * 2);
    strip.fillRect(WORLD_W - WALL - 2, WALL, 2, WORLD_H - WALL * 2);
    strip.fillStyle(PAL.CYAN, 0.55);
    strip.fillRect(WALL, WALL, 26, 2);
    strip.fillRect(WALL, WALL, 2, 26);
    strip.fillRect(WORLD_W - WALL - 26, WORLD_H - WALL - 2, 26, 2);
    strip.fillRect(WORLD_W - WALL - 2, WORLD_H - WALL - 26, 2, 26);

    var rng = new Phaser.Math.RandomDataGenerator(['sweep-facility-v1']);
    var i, x, y;
    // 파괴된 장식 (비물리 데칼): 균열/잔해/화학액/붕괴 장비
    var decalKeys = ['crackTex', 'debrisTex', 'spillTex', 'unitTex', 'debrisTex', 'crackTex'];
    for (i = 0; i < 34; i++) {
      x = rng.between(90, WORLD_W - 90);
      y = rng.between(90, WORLD_H - 90);
      this.markWorld(this.add.image(x, y, decalKeys[i % decalKeys.length]))
        .setScale(rng.realInRange(1, 1.8)).setAlpha(rng.realInRange(0.5, 0.85))
        .setDepth(-1).setRotation(rng.rotation() * 0.3);
    }
    // 시안 장비 조명 (일부 점멸)
    for (i = 0; i < 14; i++) {
      x = rng.between(140, WORLD_W - 140);
      y = rng.between(140, WORLD_H - 140);
      var glow = this.markWorld(this.add.image(x, y, 'cyanGlow'))
        .setScale(rng.realInRange(1.6, 3.4), rng.realInRange(1, 1.7))
        .setAlpha(0.32).setBlendMode('ADD').setDepth(-1);
      if (i < 5) {
        this.tweens.add({
          targets: glow, alpha: 0.12, duration: rng.between(700, 2000),
          yoyo: true, repeat: -1, ease: 'Sine.InOut', delay: rng.between(0, 1200)
        });
      }
    }
    // 비상등 (아껴서 4개): 붉은 점멸
    for (i = 0; i < 4; i++) {
      x = rng.between(200, WORLD_W - 200);
      y = rng.between(200, WORLD_H - 200);
      this.markWorld(this.add.image(x, y, 'redGlow')).setScale(2.6).setAlpha(0.3).setBlendMode('ADD').setDepth(-1);
      var bc = this.markWorld(this.add.image(x, y, 'beaconTex')).setDepth(1);
      this.tweens.add({
        targets: [bc], alpha: 0.25, duration: rng.between(500, 900),
        yoyo: true, repeat: -1, ease: 'Sine.InOut', delay: rng.between(0, 800)
      });
    }
  }
  /* 인터랙티브 기물: 충격파에 밀리고, 벽/적과 충돌, 약한 장비는 파괴됨 */
  buildProps() {
    this.props = this.physics.add.group();
    var rng = new Phaser.Math.RandomDataGenerator(['sweep-props-v1']);
    var placed = [{ x: 600, y: 500 }];
    for (var i = 0; i < 12; i++) {
      var x, y, ok, tries = 0;
      do {
        x = rng.between(140, WORLD_W - 140);
        y = rng.between(140, WORLD_H - 140);
        ok = true;
        for (var j = 0; j < placed.length; j++) {
          if (Phaser.Math.Distance.Between(x, y, placed[j].x, placed[j].y) < 190) { ok = false; break; }
        }
        tries++;
      } while (!ok && tries < 30);
      if (!ok) continue;
      placed.push({ x: x, y: y });
      var fragile = i % 3 === 2;
      var p = this.props.create(x, y, fragile ? 'equipTex' : 'crateTex');
      p.knock = new Phaser.Math.Vector2(0, 0);
      p.fragile = fragile;
      p.knockMul = fragile ? 1.1 : 1.5;
      p.lastSp = 0;
      p.setDepth(3);
      p.setCollideWorldBounds(true);
      p.body.onWorldBounds = true;
      p.body.mass = 4; // 플레이어 밀림·기물끼리 겹침 방지 (충격파 넉백은 knock 벡터로 동작)
      p.body.setCircle(fragile ? 8 : 11, fragile ? 2 : 1, fragile ? 7 : 1);
      this.markWorld(p);
    }
  }

  /* ---------- HUD (PC/모바일 분리 레이아웃, 동일 아이덴티티) ---------- */
  buildHud() {
    var us = this.us;
    this.vignetteG = this.markUi(this.add.graphics().setScrollFactor(0).setDepth(92));
    this.drawVignette();
    if (TOUCH_UI) {
      // 모바일: 체력·어빌리티 정보는 상단, 조이스틱은 좌하단(동적), 어빌리티 버튼은 우하단
      this.hudHeartsX = 16 * us;
      this.hudHeartsY = 20 * us;
      this.comboText = this.markUi(this.add.text(this.scale.width / 2, Math.round(30 * us), '', {
        fontSize: Math.round(28 * us) + 'px', color: CSS.CYAN, fontStyle: 'bold', resolution: RES_TEXT
      })).setOrigin(0.5).setScrollFactor(0).setDepth(100);
      this.waveText = this.markUi(this.add.text(this.scale.width / 2, Math.round(14 * us), '', {
        fontSize: Math.round(13 * us) + 'px', color: CSS.DIM, resolution: RES_TEXT
      })).setOrigin(0.5, 0).setScrollFactor(0).setDepth(100);
      this.gaugeSegs = 10;
      this.gaugeSegW = 10 * us;
      this.gaugeH = 14 * us;
      this.gaugeOriginRight = true;
      this.gaugeX = this.scale.width - 16 * us;
      this.gaugeY = 18 * us;
    } else {
      // PC: 좌상단 체력 패널, 우하단 어빌리티 게이지, 중앙은 비움
      this.hudPanel = this.markUi(this.add.rectangle(14 * us, 14 * us, 216 * us, 96 * us, PAL.PANEL, 0.9)
        .setOrigin(0).setScrollFactor(0).setDepth(99)).setStrokeStyle(DPR, PAL.METAL, 1);
      this.hudAccent = this.markUi(this.add.rectangle(14 * us, 14 * us, 3 * DPR, 96 * us, PAL.CYAN, 0.8)
        .setOrigin(0).setScrollFactor(0).setDepth(99));
      this.hudHeartsX = 27 * us;
      this.hudHeartsY = 34 * us;
      this.hudWave = this.markUi(this.add.text(27 * us, 58 * us, '', {
        fontSize: Math.round(15 * us) + 'px', color: CSS.LIGHT, letterSpacing: 1, resolution: RES_TEXT
      })).setOrigin(0, 0).setScrollFactor(0).setDepth(100);
      this.hudEnemies = this.markUi(this.add.text(27 * us, 82 * us, '', {
        fontSize: Math.round(12 * us) + 'px', color: CSS.DIM, resolution: RES_TEXT
      })).setOrigin(0, 0).setScrollFactor(0).setDepth(100);
      this.comboText = this.markUi(this.add.text(this.scale.width / 2, Math.round(58 * us), '', {
        fontSize: Math.round(28 * us) + 'px', color: CSS.CYAN, fontStyle: 'bold', resolution: RES_TEXT
      })).setOrigin(0.5).setScrollFactor(0).setDepth(100);
      this.gaugeSegs = 12;
      this.gaugeSegW = 13 * us;
      this.gaugeH = 18 * us;
      this.gaugeOriginRight = true;
      this.gaugeX = this.scale.width - 16 * us;
      this.gaugeY = this.scale.height - 16 * us;
      this.gaugeLabel = this.markUi(this.add.text(this.gaugeX - this.gaugeSegs * (this.gaugeSegW + 3 * us), this.gaugeY - this.gaugeH - 12 * us, '충격파', {
        fontSize: Math.round(12 * us) + 'px', color: CSS.DIM, resolution: RES_TEXT
      })).setOrigin(1, 1).setScrollFactor(0).setDepth(100);
    }
    this.gaugeG = this.markUi(this.add.graphics().setScrollFactor(0).setDepth(100));
    var iconX = this.gaugeX - this.gaugeSegs * (this.gaugeSegW + 3 * us) - (TOUCH_UI ? 16 : 26) * us;
    var iconY = this.gaugeY + (TOUCH_UI ? 0 : 0) - this.gaugeH / 2;
    if (!TOUCH_UI) iconY = this.gaugeY - this.gaugeH / 2;
    this.gaugeIcon = this.markUi(this.add.image(iconX, TOUCH_UI ? this.gaugeY + this.gaugeH / 2 : iconY + this.gaugeH / 2, 'boltTex'))
      .setScrollFactor(0).setDepth(100);
    this.gaugeIcon.setScale(us * (TOUCH_UI ? 0.9 : 1.1));
    this.drawGauge();
    this.refreshHearts();
  }
  buildAbilityButton() {
    var us = this.us;
    var bx = this.scale.width - 78 * us, by = this.scale.height - 84 * us;
    this.abilityBtn = { x: bx, y: by, r: 44 * us };
    var bg = this.markUi(this.add.circle(bx, by, 44 * us, PAL.PANEL, 0.72)).setScrollFactor(0).setDepth(94)
      .setStrokeStyle(2 * DPR, PAL.CYAN, 0.5);
    var icon = this.markUi(this.add.image(bx, by, 'boltTex')).setScrollFactor(0).setDepth(95).setScale(us * 2.2);
    this.abilityBtnBg = bg;
    this.abilityBtnIcon = icon;
  }
  refreshHearts() {
    var us = this.us;
    if (this._hpShown === this.hp && this._maxShown === this.stats.maxHP) return;
    this._hpShown = this.hp;
    this._maxShown = this.stats.maxHP;
    this.heartImgs.forEach(function (im) { im.destroy(); });
    this.heartImgs = [];
    for (var i = 0; i < this.stats.maxHP; i++) {
      var im = this.markUi(this.add.image(this.hudHeartsX + i * 24 * us, this.hudHeartsY, i < this.hp ? 'heartTex' : 'heartEmptyTex'))
        .setScrollFactor(0).setDepth(100).setScale(us * 0.9);
      this.heartImgs.push(im);
    }
  }
  drawGauge() {
    var g = this.gaugeG, us = this.us;
    g.clear();
    var i, segW = this.gaugeSegW, gap = 3 * us, h = this.gaugeH;
    var total = this.gaugeSegs * segW + (this.gaugeSegs - 1) * gap;
    var right = this.gaugeX, left = right - total;
    var y = this.gaugeY;
    var cool = this.cooldown > 0;
    for (i = 0; i < this.gaugeSegs; i++) {
      var x = right - (i + 1) * segW - i * gap;
      g.fillStyle(0x101a23, 0.85);
      g.fillRect(x, y, segW, h);
      var fill = Phaser.Math.Clamp(this.charge * this.gaugeSegs - i, 0, 1);
      if (fill > 0) {
        g.fillStyle(PAL.CYAN, cool ? 0.45 : 1);
        g.fillRect(x, y + h * (1 - fill), segW, h * fill);
      }
      g.lineStyle(DPR, PAL.METAL, 0.8);
      g.strokeRect(x, y, segW, h);
    }
    this.gaugeIcon.setAlpha(cool ? 0.4 : 1);
    if (this.abilityBtnBg) {
      this.abilityBtnBg.setStrokeStyle(2 * DPR, PAL.CYAN, this.charging ? 1 : 0.5);
      this.abilityBtnIcon.setAlpha(cool ? 0.4 : 1).setScale(us * (this.charging ? 2.5 : 2.2));
    }
  }
  drawVignette() {
    var g = this.vignetteG, w = this.scale.width, h = this.scale.height, us = this.us;
    g.clear();
    g.fillGradientStyle(PAL.VOID, PAL.VOID, PAL.VOID, PAL.VOID, 0.42, 0.42, 0, 0);
    g.fillRect(0, 0, w, 80 * us);
    g.fillGradientStyle(PAL.VOID, PAL.VOID, PAL.VOID, PAL.VOID, 0, 0, 0.48, 0.48);
    g.fillRect(0, h - 90 * us, w, 90 * us);
    g.fillGradientStyle(PAL.VOID, PAL.VOID, PAL.VOID, PAL.VOID, 0.4, 0, 0.4, 0);
    g.fillRect(0, 0, 60 * us, h);
    g.fillGradientStyle(PAL.VOID, PAL.VOID, PAL.VOID, PAL.VOID, 0, 0.4, 0, 0.4);
    g.fillRect(w - 60 * us, 0, 60 * us, h);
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
    p.body.setCircle(6, 0, 0);
    p.setVelocity((dx / d) * speed, (dy / d) * speed);
    p.charge = charge;
    p.bouncesLeft = this.stats.bounces;
    p.dead = false;
    this.markWorld(p);
    // 발사 반동: 시안 링 + 플레이어 스퀘시
    this.ringFx(px, py, 30 + 40 * charge, PAL.CYAN, 0.7);
    this.doShake(60, 0.001 + 0.002 * charge);
    this.tweens.add({ targets: this.player, scaleX: 0.92, scaleY: 1.06, duration: 60, yoyo: true, ease: 'Quad.Out' });
  }

  explode(x, y, charge) {
    var radius = (90 + 150 * charge) * this.stats.blastMul;
    var force = (340 + 720 * charge) * this.stats.forceMul;
    // 시안 확장 링 (본 링 + 잔향)
    this.ringFx(x, y, radius, PAL.CYAN, 1);
    var self = this;
    this.time.delayedCall(70, function () { if (self.scene) self.ringFx(x, y, radius * 0.72, PAL.CYAN, 0.4); });
    // 코어 플래시
    var flash = this.markWorld(this.add.image(x, y, 'flashTex')).setDepth(16).setScale(radius / 22);
    this.tweens.add({ targets: flash, alpha: 0, scale: radius / 14, duration: 150, ease: 'Cubic.Out', onComplete: () => flash.destroy() });
    this.burstFx(x, y, 0.5 + charge, 'cyan');
    this.dustPuff(x, y, Math.round(6 + 12 * charge));
    this.doShake(90, 0.002 + 0.005 * charge);
    var i;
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
    // 기물 물리 반응: 밀리고, 약한 장비는 붕괴
    this.props.children.iterate(function (p) {
      if (!p || !p.active) return;
      var dx = p.x - x, dy = p.y - y;
      var d2 = dx * dx + dy * dy;
      if (d2 > (radius + 14) * (radius + 14)) return;
      var d = Math.sqrt(d2) || 1;
      var falloff = 1 - 0.5 * Math.min(1, d / radius);
      var imp = force * falloff * p.knockMul;
      p.knock.x += (dx / d) * imp;
      p.knock.y += (dy / d) * imp;
      if (p.fragile && charge > 0.45 && d < radius * 0.7) self.breakProp(p);
    });
    if (charge > 0.6) this.hitstop(45);
  }
  breakProp(p) {
    if (!p || !p.active) return;
    this.burstFx(p.x, p.y, 0.6, 'spark');
    this.dustPuff(p.x, p.y, 8);
    this.doShake(70, 0.003);
    p.destroy();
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
    var kind = e.kind === 'mech' ? 'yellow' : (e.kind === 'special' ? 'purple' : 'red');
    this.burstFx(e.x, e.y, 0.4, kind);
    this.kills++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboUntil = this.time.now + 1800;
    if (this.combo >= 2) {
      this.comboText.setText(this.combo + ' 콤보!');
      this.comboText.setScale(1.3);
      this.tweens.add({ targets: this.comboText, scale: 1, duration: 150 });
    }
    // 펄스 트윈 등 대상이 남아있는 반복 트윈이 파괴된 스프라이트를 참조하지 않도록 정리
    this.tweens.killTweensOf(e);
    e.destroy();
  }
  impactFx(x, y, speed) {
    var s = Math.min(1, speed / 900);
    this.ringFx(x, y, 40 + 90 * s, 0xd97a86, 0.8);
    this.burstFx(x, y, 0.3 + 0.4 * s, 'red');
    this.dustPuff(x, y, Math.round(2 + 5 * s));
    this.doShake(70, 0.003 + 0.005 * s);
    if (s > 0.5) this.hitstop(40);
  }
  dustPuff(x, y, count) {
    if (this.dustFx) this.dustFx.explode(count, x, y);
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
  /* 기물↔적: 적↔적과 동일하게 분리 전 접근 속도를 캡처해 운동량을 전달한다 */
  processPropCollision(prop, enemy) {
    if (!prop || !enemy || !prop.active || !enemy.active || !prop.body || !enemy.body || !prop.knock || !enemy.knock) return false;
    var dx = enemy.x - prop.x, dy = enemy.y - prop.y;
    var distance = Math.hypot(dx, dy) || 1;
    var nx = dx / distance, ny = dy / distance;
    var rvx = enemy.body.velocity.x - prop.body.velocity.x;
    var rvy = enemy.body.velocity.y - prop.body.velocity.y;
    var pairData = this.enemyImpactPairs.get(prop);
    if (!pairData) {
      pairData = new WeakMap();
      this.enemyImpactPairs.set(prop, pairData);
    }
    pairData.set(enemy, {
      approach: Math.max(0, -(rvx * nx + rvy * ny)),
      nx: nx,
      ny: ny
    });
    return true;
  }
  onPropEnemy(prop, enemy) {
    if (!prop || !enemy || !prop.active || !enemy.active || !prop.knock || !enemy.knock) return;
    var collision = this.takeEnemyCollisionData(prop, enemy);
    if (!collision) return;
    var approach = collision.approach;
    var nx = collision.nx, ny = collision.ny;
    var now = this.time.now;
    if (approach > MIN_CRASH_SPEED && now >= this.getEnemyPairCooldown(prop, enemy)) {
      this.setEnemyPairCooldown(prop, enemy, now + 120);
      var transfer = Math.min(approach, 900) * 0.45;
      // 적은 기물에서 멀어지는 방향으로 밀리고, 기물은 그 반대방향 운동량을 받아 감속된다
      this.addKnockback(enemy, nx * transfer * 0.7, ny * transfer * 0.7);
      prop.knock.x -= nx * transfer * 0.3;
      prop.knock.y -= ny * transfer * 0.3;
      var propSpeed = prop.knock.length();
      if (propSpeed > KNOCK_MAX_SPEED) {
        var s = KNOCK_MAX_SPEED / propSpeed;
        prop.knock.x *= s;
        prop.knock.y *= s;
      }
      this.damageEnemy(enemy, (approach - MIN_CRASH_SPEED) * 0.012 * this.stats.colDamageMul);
      this.impactFx((prop.x + enemy.x) / 2, (prop.y + enemy.y) / 2, approach);
      if (prop.fragile && approach > 620) this.breakProp(prop);
    }
  }
  onWorldBounds(body, up, down, left, right) {
    var e = body.gameObject;
    if (!e || !e.knock) return;
    if (this.props && this.props.contains(e)) {
      // 기물: 벽 충돌 — 먼지, 약한 장비는 고속 충돌 시 붕괴
      var pSp = 0;
      if (left) pSp = Math.max(pSp, -e.knock.x);
      if (right) pSp = Math.max(pSp, e.knock.x);
      if (up) pSp = Math.max(pSp, -e.knock.y);
      if (down) pSp = Math.max(pSp, e.knock.y);
      if (left) e.knock.x = Math.abs(e.knock.x) * 0.5;
      if (right) e.knock.x = -Math.abs(e.knock.x) * 0.5;
      if (up) e.knock.y = Math.abs(e.knock.y) * 0.5;
      if (down) e.knock.y = -Math.abs(e.knock.y) * 0.5;
      if (pSp > 260) this.dustPuff(e.x, e.y, 4);
      if (e.fragile && pSp > 620) this.breakProp(e);
      return;
    }
    if (!this.enemies || !this.enemies.contains(e)) return;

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
    this.cameras.main.flash(120, 217, 65, 65);
    this.uiCam.flash(120, 217, 65, 65);
    this.vibe(60);
    // 피격 반응: 플레이어 스퀘시
    this.tweens.add({ targets: this.player, scaleX: 1.14, scaleY: 0.88, duration: 70, yoyo: true, ease: 'Quad.Out' });
    var dx = e.x - player.x, dy = e.y - player.y;
    var d = Math.hypot(dx, dy) || 1;
    this.addKnockback(e, (dx / d) * 260, (dy / d) * 260);
    if (this.hp <= 0) this.gameOver();
  }

  /* ---------- 적/웨이브 ---------- */
  spawnEnemy(x, y, kind) {
    var key = kind === 'mech' ? 'mech0' : (kind === 'special' ? 'spec0' : 'hum_down0');
    var e = this.enemies.create(x, y, key);
    e.kind = kind;
    e.seed = Math.random() * 1000;
    e.animT = 0;
    if (kind === 'mech') {
      e.body.setCircle(10, 6, 2);
      e.hp = 2 + this.wave * 0.5;
      e.speed = Math.min(200, 140 + this.wave * 3);
      e.knockMul = 1.35;
    } else if (kind === 'special') {
      e.body.setCircle(14, 4, 2);
      e.hp = 9 + this.wave * 1.6;
      e.speed = Math.min(95, 60 + this.wave * 1.5);
      e.knockMul = 0.6;
      this.tweens.add({ targets: e, scaleX: 1.07, scaleY: 0.94, duration: 620, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    } else {
      e.body.setCircle(11, 3, 7);
      e.hp = 4 + this.wave * 1.2;
      e.speed = Math.min(140, 80 + this.wave * 2);
      e.knockMul = 1;
    }
    e.knock = new Phaser.Math.Vector2(0, 0);
    e.lastSp = 0;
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
    // 특수 적(실험체): 웨이브 4부터 등장
    var specialCount = this.wave >= 4 ? Math.min(4, Math.floor((this.wave - 2) / 2)) : 0;
    var lightCount = Math.floor(count * Math.min(0.35, 0.1 + this.wave * 0.03));
    var kinds = [];
    var i;
    for (i = 0; i < specialCount; i++) kinds.push('special');
    for (i = 0; i < lightCount; i++) kinds.push('mech');
    while (kinds.length < count) kinds.push('human');
    Phaser.Utils.Array.Shuffle(kinds);
    for (i = 0; i < count; i++) {
      var x, y, tries = 0;
      do {
        x = Phaser.Math.Between(WALL + 60, WORLD_W - WALL - 60);
        y = Phaser.Math.Between(WALL + 60, WORLD_H - WALL - 60);
        tries++;
      } while (Phaser.Math.Distance.Between(x, y, this.player.x, this.player.y) < 450 && tries < 20);
      this.spawnEnemy(x, y, kinds[i]);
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
    var bg = this.markUi(this.add.rectangle(cx, cy, w, h, PAL.VOID, 0.85)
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
    var head = pixHeading(this, cx, headY, '강화 선택', 26 * ui, { depth: 201, color: CSS.COAT });
    this.selectUi.push(head);
    var headLine = this.markUi(this.add.rectangle(cx, headY + 18 * ui, 120 * ui, 2 * DPR, PAL.CYAN, 0.7)).setScrollFactor(0).setDepth(201);
    this.selectUi.push(headLine);
    picks.forEach(function (u, i) {
      var x = vertical ? cx : cx + (i - 1) * (cw + 16 * ui);
      var y = vertical ? y0 + i * (ch + gapY) : cy;
      var g = self.markUi(self.add.graphics()).setScrollFactor(0).setDepth(201);
      var drawCard = (hot) => {
        g.clear();
        g.fillStyle(hot ? 0x1d2b37 : PAL.PANEL, 1);
        g.fillRect(x - cw / 2, y - ch / 2, cw, ch);
        g.lineStyle(DPR, hot ? PAL.CYAN : PAL.METAL, hot ? 0.95 : 1);
        g.strokeRect(x - cw / 2, y - ch / 2, cw, ch);
        g.fillStyle(PAL.CYAN, hot ? 0.9 : 0.5);
        g.fillRect(x - cw / 2, y - ch / 2, cw, 2 * DPR);
      };
      drawCard(false);
      var index = self.markUi(self.add.text(x - cw / 2 + 16 * ui, y - ch / 2 + 17 * ui, '0' + (i + 1), {
        fontSize: Math.round(12 * ui) + 'px', color: CSS.CYAN, letterSpacing: 1, resolution: RES_TEXT
      })).setOrigin(0, 0).setScrollFactor(0).setDepth(202);
      var name = self.markUi(self.add.text(x, y - (vertical ? 7 : 20) * ui, u.name, {
        fontSize: Math.round(19 * ui) + 'px', color: CSS.COAT, fontStyle: 'bold', resolution: RES_TEXT
      })).setOrigin(0.5).setScrollFactor(0).setDepth(202);
      var desc = self.markUi(self.add.text(x, y + (vertical ? 25 : 29) * ui, u.desc, {
        fontSize: Math.round(14 * ui) + 'px', color: CSS.DIM, align: 'center',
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
    this.markUi(this.add.rectangle(cx, cy, w, h, PAL.VOID, 0.85).setScrollFactor(0).setDepth(200));
    var pw = Math.min(440 * ui, w - 36 * DPR), ph = Math.min(340 * ui, h - 48 * DPR);
    var pg = this.markUi(this.add.graphics()).setScrollFactor(0).setDepth(201);
    pg.fillStyle(0x121b24, 1);
    pg.fillRect(cx - pw / 2, cy - ph / 2, pw, ph);
    pg.lineStyle(DPR, PAL.METAL, 1);
    pg.strokeRect(cx - pw / 2, cy - ph / 2, pw, ph);
    pg.fillStyle(PAL.RED, 0.85);
    pg.fillRect(cx - pw / 2, cy - ph / 2, pw, 2 * DPR);
    this.markUi(pixHeading(this, cx, cy - ph / 2 + 42 * ui, '게임 종료', 30 * ui, { depth: 202, color: CSS.COAT }));
    var isBest = this.wave >= best && this.wave > 0;
    var self = this;
    var stat = (label, val, dy, color) => {
      self.markUi(self.add.text(cx - pw / 2 + 28 * ui, cy - ph / 2 + 96 * ui + dy, label, {
        fontSize: Math.round(14 * ui) + 'px', color: CSS.DIM, resolution: RES_TEXT
      })).setOrigin(0, 0.5).setScrollFactor(0).setDepth(202);
      self.markUi(self.add.text(cx + pw / 2 - 28 * ui, cy - ph / 2 + 96 * ui + dy, val, {
        fontSize: Math.round(16 * ui) + 'px', color: color || CSS.COAT, fontStyle: 'bold', resolution: RES_TEXT
      })).setOrigin(1, 0.5).setScrollFactor(0).setDepth(202);
    };
    stat('도달 웨이브', String(this.wave), 0, CSS.CYAN);
    stat('처치', String(this.kills), 29 * ui);
    stat('최대 콤보', String(this.maxCombo), 58 * ui);
    stat('최고 기록', isBest ? this.wave + '  갱신!' : best + ' 웨이브', 87 * ui, CSS.LIGHT);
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
      g.fillStyle(hot ? 0x1d2b37 : PAL.PANEL, 1);
      g.fillRect(x - bw / 2, y - bh / 2, bw, bh);
      g.lineStyle(DPR, hot ? PAL.CYAN : PAL.METAL, hot ? 0.95 : 1);
      g.strokeRect(x - bw / 2, y - bh / 2, bw, bh);
    };
    draw(false);
    var tx = this.markUi(this.add.text(x, y, label, {
      fontSize: Math.round(16 * ui) + 'px', color: CSS.COAT, resolution: RES_TEXT
    })).setOrigin(0.5).setScrollFactor(0).setDepth(203);
    var hit = this.markUi(this.add.rectangle(x, y, bw, bh)).setInteractive({ useHandCursor: true }).setAlpha(0.001).setScrollFactor(0).setDepth(204);
    hit.on('pointerover', () => draw(true));
    hit.on('pointerout', () => draw(false));
    hit.on('pointerdown', cb);
  }

  /* ---------- 이펙트/연출 ---------- */
  ringFx(x, y, radius, color, alpha) {
    var target = radius / 29;
    var img = this.markWorld(this.add.image(x, y, 'ring')).setTint(color).setAlpha(alpha)
      .setScale(target * 0.2).setDepth(15);
    this.tweens.add({ targets: img, scale: target, alpha: 0, duration: 260 + radius * 0.3, ease: 'Cubic.Out', onComplete: () => img.destroy() });
  }
  burstFx(x, y, power, kind) {
    this.fx[kind || 'cyan'].explode(Math.round(8 + 26 * power), x, y);
  }
  announce(msg) {
    var ui = this.us;
    var t = pixHeading(this, this.scale.width / 2, this.scale.height / 2 - 40 * DPR, msg, 30 * ui, {
      depth: 150, color: msg.indexOf('WAVE') === 0 ? CSS.COAT : CSS.CYAN
    });
    this.markUi(t);
    this.tweens.add({ targets: t, alpha: 0, y: '-=28', duration: 1200, delay: 450, onComplete: () => t.destroy() });
  }
  drawAim() {
    this.aimG.clear();
    if (!this.charging) return;
    var px = this.player.x, py = this.player.y;
    var dx = this.aimPoint.x - px, dy = this.aimPoint.y - py;
    var d = Math.hypot(dx, dy) || 1;
    var len = 40 + this.charge * 120;
    this.aimG.lineStyle(2 + this.charge * 3, PAL.CYAN, 0.35 + this.charge * 0.4);
    this.aimG.lineBetween(px, py, px + (dx / d) * len, py + (dy / d) * len);
    this.aimG.lineStyle(3, PAL.CYAN, 0.8);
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
    this.cameras.main.setZoom(DPR); // fitCanvas에서 DPR이 갱신된 경우 월드 카메라 배율도 동기화
    if (this.comboText) this.comboText.setX(this.scale.width / 2).setFontSize(Math.round(28 * us));
    if (this.waveText) this.waveText.setPosition(this.scale.width / 2, Math.round(14 * us));
    if (this.hudWave) this.hudWave.setPosition(27 * us, 58 * us).setFontSize(Math.round(15 * us));
    if (this.hudEnemies) this.hudEnemies.setPosition(27 * us, 82 * us).setFontSize(Math.round(12 * us));
    if (this.hudPanel) this.hudPanel.setSize(Math.round(216 * us), Math.round(96 * us));
    if (this.hudAccent) { this.hudAccent.setPosition(14 * us, 14 * us); this.hudAccent.setSize(3 * DPR, 96 * us); }
    this.hudHeartsX = (TOUCH_UI ? 16 : 27) * us;
    this.hudHeartsY = (TOUCH_UI ? 20 : 34) * us;
    this._hpShown = -1;
    this.refreshHearts();
    this.gaugeX = this.scale.width - 16 * us;
    this.gaugeY = TOUCH_UI ? 18 * us : this.scale.height - 16 * us;
    this.gaugeSegW = (TOUCH_UI ? 10 : 13) * us;
    this.gaugeH = (TOUCH_UI ? 14 : 18) * us;
    if (this.gaugeIcon) {
      this.gaugeIcon.setScale(us * (TOUCH_UI ? 0.9 : 1.1));
      // buildHud와 동일한 기준 유지: 터치 UI는 게이지 아래, PC는 게이지 중앙 높이
      this.gaugeIcon.setPosition(
        this.gaugeX - this.gaugeSegs * (this.gaugeSegW + 3 * us) - (TOUCH_UI ? 16 : 26) * us,
        TOUCH_UI ? this.gaugeY + this.gaugeH / 2 : this.gaugeY
      );
    }
    if (this.gaugeLabel) {
      this.gaugeLabel.setPosition(this.gaugeX - this.gaugeSegs * (this.gaugeSegW + 3 * us), this.gaugeY - this.gaugeH - 12 * us);
    }
    if (this.abilityBtnBg) {
      var bx = this.scale.width - 78 * us, by = this.scale.height - 84 * us;
      this.abilityBtn = { x: bx, y: by, r: 44 * us };
      this.abilityBtnBg.setPosition(bx, by).setRadius(44 * us);
      this.abilityBtnIcon.setPosition(bx, by);
    }
    this.drawGauge();
    this.drawVignette();
    this.stickR = 60 * us;
    this.stickMove.base.setScale(us); this.stickMove.thumb.setScale(us);
    this.stickAim.base.setScale(us); this.stickAim.thumb.setScale(us);
  }

  /* ---------- 캐릭터 애니메이션 ---------- */
  animFrame(prefix, t, fps) {
    return prefix + (Math.floor(t * fps) % 2);
  }
  updateFacing(sprite, vx, vy, prefix) {
    var speed = Math.abs(vx) + Math.abs(vy);
    var moving = speed > 20;
    if (moving) {
      var face;
      if (Math.abs(vx) > Math.abs(vy)) face = 'side';
      else face = vy > 0 ? 'down' : 'up';
      if (face !== sprite.face) { sprite.face = face; sprite.animT = 0; }
    }
    sprite.setTexture(moving ? this.animFrame(prefix + sprite.face, sprite.animT, 7) : prefix + sprite.face + '0');
    // side에서 다른 방향으로 전환된 뒤 반전 상태가 남지 않도록 매 프레임 확정
    sprite.setFlipX(sprite.face === 'side' ? vx < 0 : false);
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
    this.player.animT += dt;

    // 조이스틱 조준: 스틱 방향으로 조준점 갱신 (차징 & 발사도 조이스틱)
    if (this.aimTouch && this.aimVec.lengthSq() > 0.001) {
      this.aimPoint.set(this.player.x + this.aimVec.x * 240, this.player.y + this.aimVec.y * 240);
    }

    // 차징
    if (this.charging && this.cooldown <= 0) {
      this.charge = Math.min(1, this.charge + (dt / CHARGE_MAX) * this.stats.chargeMul);
    }
    this.drawAim();
    this.drawGauge();

    // 적: 마찰 감속 + 추적 AI + 카테고리별 애니메이션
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

      // 착지 먼지: 강한 넉백이 멈출 때
      if (e.lastSp > 300 && knockSpeed < 120) self.dustPuff(e.x, e.y, 3);
      e.lastSp = knockSpeed;

      // 카테고리별 애니메이션
      e.animT += dt;
      if (e.kind === 'mech') {
        e.setTexture('mech' + (Math.floor(time / 90) % 2));
        e.setRotation(Math.sin((time + e.seed) * 0.005) * 0.06);
      } else if (e.kind === 'special') {
        // 펄스는 스폰 시 트윈 처리
      } else {
        self.updateFacing(e, e.body.velocity.x, e.body.velocity.y, 'hum_');
      }
    });

    // 기물: 마찰 감속 슬라이드 + 이동 먼지
    this.props.children.iterate(function (p) {
      if (!p || !p.active || !p.knock) return;
      var damp = Math.pow(KNOCK_DAMPING * 0.94, dt * 60);
      p.knock.x *= damp;
      p.knock.y *= damp;
      var sp = p.knock.length();
      if (sp < KNOCK_STOP_SPEED) {
        if (p.lastSp > 260) self.dustPuff(p.x, p.y, 4);
        p.knock.set(0, 0);
        sp = 0;
      }
      p.body.setVelocity(p.knock.x, p.knock.y);
      if (sp > 260 && Math.random() < dt * 6) self.dustPuff(p.x, p.y, 1);
      p.lastSp = sp;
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
          self.ringFx(p.x, p.y, 30, PAL.CYAN, 0.5);
        } else {
          p.dead = true;
          self.explode(p.x, p.y, p.charge);
          p.destroy();
        }
      }
    });

    // 플레이어 걷기 애니메이션
    this.updateFacing(this.player, this.player.body.velocity.x, this.player.body.velocity.y, 'player_');

    // 콤보 윈도우
    if (this.combo > 0 && time > this.comboUntil) {
      this.combo = 0;
      this.comboText.setText('');
    }

    // 웨이브 클리어 체크 + HUD (활성 적 수는 프레임당 1회만 집계)
    var alive = this.enemies.countActive(true);
    if (this.waveStarted && !this.selecting && alive === 0) {
      this.onWaveClear();
    }

    // HUD
    this.refreshHearts();
    var waveLabel = 'WAVE ' + this.wave;
    if (this.hardcore) waveLabel = 'HARDCORE · ' + waveLabel;
    if (this.hudWave) this.hudWave.setText(waveLabel);
    if (this.waveText) this.waveText.setText(waveLabel);
    if (this.hudEnemies) this.hudEnemies.setText('남은 적 ' + alive);
  }
}

/* HiDPI 픽셀 렌더링 구조:
 * - pixelArt: true → 전역 NEAREST 필터(픽셀 아트 선명, 무보간)
 * - 캔버스 버퍼 = CSS 픽셀 × DPR, 화면 표시 zoom = 1/DPR
 * - 월드 카메라(메인) zoom = DPR: 게임 시야 배율 유지, 버퍼 해상도 렌더링
 * - UI 카메라 무확대: HUD/오버레이는 버퍼 픽셀 좌표 (markWorld/markUi로 카메라 분리)
 */
var game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: document.body,
  pixelArt: true,
  roundPixels: true,
  backgroundColor: '#090d12',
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
  // 브라우저 확대·모니터 이동 등으로 devicePixelRatio가 바뀌면 버퍼 배율도 갱신
  DPR = Math.min(2, window.devicePixelRatio || 1);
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
