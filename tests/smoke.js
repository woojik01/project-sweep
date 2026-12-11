/*
 * Headless smoke test — project-sweep (Phaser 3.80.1 + jsdom + @napi-rs/canvas)
 * 실행: npm test  (저장소 루트에서)
 *
 * 실제 Phaser 게임 라이프사이클(부팅 → 타이틀 → 메인 → 재시작)을 Canvas 렌더러로
 * 통과시키고, PR #5의 P0 수정 사항(반전 상태, 기물↔적 운동량 전달, DPR 동기화)을
 * 회귀 단언으로 검증한다. 게임 코드(game.js)는 원본 그대로 실행된다.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const GAME_JS = path.join(__dirname, '..', 'game.js');
const VIEW_KEYS = ['devicePixelRatio', 'innerWidth', 'innerHeight'];

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
  resources: 'usable',
  runScripts: 'outside-only'
});
const { window } = dom;

const errors = [];
window.addEventListener('error', (e) => errors.push('window.onerror: ' + (e.error && e.error.stack || e.message)));
process.on('unhandledRejection', (r) => errors.push('unhandledRejection: ' + (r && r.stack || r)));

for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLCanvasElement', 'HTMLVideoElement',
  'Image', 'localStorage', 'CustomEvent', 'Event', 'MouseEvent', 'KeyboardEvent',
  'Element', 'Node', 'Document', 'DOMParser', 'XMLSerializer', 'getComputedStyle']) {
  try { global[k] = window[k]; } catch (e) { /* jsdom 미제공 전역은 건너뜀 */ }
}
global.requestAnimationFrame = window.requestAnimationFrame.bind(window);
global.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
global.self = window;
global.addEventListener = window.addEventListener.bind(window);
global.removeEventListener = window.removeEventListener.bind(window);

// jsdom이 생성자를 노출하지 않는 경우 대체 — Phaser 기능 탐지에 필요
if (!window.CanvasRenderingContext2D) window.CanvasRenderingContext2D = function CanvasRenderingContext2D() {};
global.CanvasRenderingContext2D = window.CanvasRenderingContext2D;

const Phaser = require('phaser');
window.Phaser = Phaser;
global.Phaser = Phaser;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 조건 대기: 게임 상태가 조건을 만족할 때까지 프레임이 실제로 진행되길 기다린다 */
async function waitFor(desc, fn, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 10000);
  for (;;) {
    let ok = false;
    try { ok = fn(); } catch (e) { ok = false; }
    if (ok) return ok;
    if (Date.now() > deadline) throw new Error('대기 시간 초과: ' + desc);
    await sleep(20);
  }
}

/* 뷰포트 프로퍼티 치환/복구 (jsdom은 own property이므로 디스크립터로 원상 복구) */
function captureViewport(windowRef) {
  const saved = {};
  for (const k of VIEW_KEYS) saved[k] = Object.getOwnPropertyDescriptor(windowRef, k) || null;
  return saved;
}
function overrideViewport(windowRef, values) {
  for (const k of VIEW_KEYS) {
    if (values[k] != null) Object.defineProperty(windowRef, k, { value: values[k], configurable: true });
  }
}
function restoreViewport(windowRef, saved) {
  for (const k of VIEW_KEYS) {
    if (saved[k]) Object.defineProperty(windowRef, k, saved[k]);
    else { try { delete windowRef[k]; } catch (e) { /* prototype getter면 삭제로 복구 */ } }
  }
}

/* 내부 필드 조작 캡슐화: 스프라이트를 지정 위치에 놓고 넉백 벡터로 관성을 부여한다.
 * 적 AI/기물 update가 매 프레임 body.velocity를 knock로 갱신하므로 knock를 통해야 충돌이 유지된다. */
function slam(sprite, x, y, kx, ky) {
  sprite.body.reset(x, y);
  if (sprite.knock) sprite.knock.set(kx, ky);
  sprite.body.velocity.set(kx, ky);
}

function pickCrate(scene, notThis) {
  return scene.props.getChildren().find((p) => p.active && !p.fragile && p !== notThis);
}
function pickEnemy(scene, notThis) {
  return scene.enemies.getChildren().find((e) => e.active && e !== notThis);
}
/* 피격 무적: 테스트 조작 중 우발적 게임 오버를 방지 (HP 1 하드코어에서도 이동 테스트 유지) */
function makeInvincible(scene) {
  scene.iframes = Number.MAX_SAFE_INTEGER;
}

async function main() {
  const code = fs.readFileSync(GAME_JS, 'utf8') +
    '\n;window.__game = (typeof game !== "undefined") ? game : null;';
  window.eval(code);

  const game = await waitFor('게임 생성', () => window.__game);
  await waitFor('타이틀 씬 활성화', () => {
    const t = game.scene.getScene('title');
    return t && t.scene.isActive();
  }, 20000);
  console.log('OK 부팅 → 타이틀');

  // 메인 씬 시작
  game.scene.getScene('title').scene.start('main', { hardcore: false });
  const main = await waitFor('메인 씬 초기화', () => {
    const m = game.scene.getScene('main');
    return m && m.player && m.player.active && m.enemies && m.enemies.getLength() > 0 ? m : null;
  }, 20000);
  console.log('OK 메인 씬 (적 ' + main.enemies.getLength() + ', 기물 ' + main.props.getLength() + ')');

  // --- updateFacing 단위 검증: side 전환 후 반전 리셋 + 정지 시 방향 유지 ---
  const mkSprite = () => ({ face: 'down', animT: 0, flip: null, setTexture() {}, setFlipX(f) { this.flip = f; } });
  const sp = mkSprite();
  main.updateFacing(sp, -100, 0, 'player_');
  if (sp.face !== 'side' || sp.flip !== true) throw new Error('왼쪽 이동 시 flip=true여야 함: ' + JSON.stringify(sp));
  main.updateFacing(sp, 0, 100, 'player_');
  if (sp.face !== 'down') throw new Error('아래 이동 시 face=down이어야 함');
  if (sp.flip !== false) throw new Error('P0-3 실패: side 이후 flipX 잔존');
  main.updateFacing(sp, 0, 0, 'player_');
  if (sp.face !== 'down') throw new Error('P0-3b 실패: 정지 시 마지막 방향 유지 실패, face=' + sp.face);
  console.log('OK updateFacing: 반전 리셋 + 정지 방향 유지');

  // --- 발사 → 벽 도달 폭발 ---
  main.aimPoint.set(main.player.x + 300, main.player.y);
  main.charge = 0.8;
  main.fire();
  if (main.projectiles.getLength() !== 1) throw new Error('발사 후 탄 1개여야 함: ' + main.projectiles.getLength());
  const proj = main.projectiles.getFirstAlive();
  if (proj) proj.x = main.physics.world.bounds.right - 2; // 벽 충돌 강제
  await waitFor('탄이 벽에서 폭발', () => main.projectiles.getLength() === 0, 4000);
  console.log('OK 발사/폭발 경로');

  // --- 기물 → 적: 운동량 전달 + 피해 ---
  const prop = pickCrate(main);
  const enemy = pickEnemy(main);
  if (!prop || !enemy) throw new Error('테스트용 기물/적 부족');
  const hpBefore = enemy.hp;
  slam(prop, enemy.x - 60, enemy.y, 600, 0);
  await waitFor('기물→적 충돌 등록(페어 쿨다운)', () => main.getEnemyPairCooldown(prop, enemy) > 0, 5000);
  if (enemy.active && enemy.hp >= hpBefore) throw new Error('P0-2 실패: 기물에 맞은 적이 피해를 입지 않음');
  console.log('OK 기물→적 운동량 전달 (hp ' + hpBefore + ' → ' + (enemy.active ? enemy.hp.toFixed(1) : '처치') + ')');

  // --- 적 → 기물: 반대 방향 운동량 전달 ---
  const prop2 = pickCrate(main, prop);
  const enemy2 = pickEnemy(main, enemy);
  if (!prop2 || !enemy2) throw new Error('테스트용 기물/적 부족 (2차)');
  const hp2Before = enemy2.hp;
  let propSpike = 0;
  slam(enemy2, prop2.x - 70, prop2.y, 650, 0);
  await waitFor('적→기물 충돌 등록(페어 쿨다운)', () => {
    propSpike = Math.max(propSpike, prop2.knock.length());
    return main.getEnemyPairCooldown(prop2, enemy2) > 0;
  }, 5000);
  await sleep(50);
  if (propSpike < 40 && enemy2.active) throw new Error('적→기물 운동량 전달 실패: 기물 knock 최대치 ' + propSpike.toFixed(0));
  if (enemy2.active && enemy2.hp >= hp2Before) throw new Error('적→기물 충돌에서 적 피해 없음');
  console.log('OK 적→기물 운동량 전달 (기물 knock 피크 ' + propSpike.toFixed(0) + ', hp ' + hp2Before + ' → ' + (enemy2.active ? enemy2.hp.toFixed(1) : '처치') + ')');

  // --- special 적 처치: 반복 트윈 정리 후 파괴, 후속 프레임 무예외 ---
  const spec = main.spawnEnemy(main.player.x + 500, main.player.y + 300, 'special');
  const f0 = game.loop.frame;
  main.damageEnemy(spec, 9999);
  if (spec.active) throw new Error('special 적이 파괴되지 않음');
  await waitFor('처치 후 프레임 진행', () => game.loop.frame > f0 + 10, 4000);
  console.log('OK special 적 처치 + 트윈 정리');

  // ===== P1 회귀 테스트 (신규) =====

  // --- P1-6: onProjHit dead 플래그로 중복 폭발 방지 ---
  {
    const realExplode = main.explode.bind(main);
    let explodeCalls = 0;
    main.explode = (x, y, c) => { explodeCalls++; realExplode(x, y, c); };
    try {
      const stubProj = {
        dead: false,
        x: main.player.x + 800, y: main.player.y + 200, charge: 0.5,
        destroy() { this.dead = true; }
      };
      main.onProjHit(stubProj, null);
      if (explodeCalls !== 1) throw new Error('P1-6 실패: 첫 충돌에서 폭발 1회여야 함 (호출 ' + explodeCalls + ')');
      main.onProjHit(stubProj, null);
      if (explodeCalls !== 1) throw new Error('P1-6 실패: dead 플래그 없이 중복 폭발 (호출 ' + explodeCalls + ')');
      if (stubProj.dead !== true) throw new Error('P1-6 실패: dead 플래그 미설정');
    } finally {
      delete main.explode; // own property 제거 → 원본 프로토타입 메서드 복원
    }
    console.log('OK P1-6 투사체 중복 폭발 방지');
  }

  // --- P1-5: 월드 경계 충돌 — 넉백 반사 + 속도 비례 피해 ---
  {
    const wallEnemy = main.spawnEnemy(main.player.x + 400, main.player.y, 'human');
    wallEnemy.hp = 100;
    wallEnemy.dmgCd = 0;
    wallEnemy.body.reset(main.physics.world.bounds.right - 60, main.player.y);
    wallEnemy.knock.set(500, 0); // 500 > MIN_CRASH_SPEED(150) → 피해 + 반사
    main.onWorldBounds(wallEnemy.body, false, false, false, true);
    if (Math.abs(wallEnemy.knock.x - (-250)) > 0.001) {
      throw new Error('P1-5 실패: 넉백 반사값 이상 (' + wallEnemy.knock.x + ', 기대 -250 = -500×0.5)');
    }
    if (wallEnemy.active && Math.abs(wallEnemy.hp - 93) > 0.001) {
      throw new Error('P1-5 실패: 벽 충돌 피해 이상 (hp ' + wallEnemy.hp + ', 기대 93 = 100-(500-150)×0.02)');
    }
    wallEnemy.dmgCd = 0;
    wallEnemy.knock.set(100, 0); // 100 < 150 → 반사만, 피해 없음
    const hpLowBefore = wallEnemy.hp;
    main.onWorldBounds(wallEnemy.body, false, false, false, true);
    if (Math.abs(wallEnemy.knock.x - (-50)) > 0.001) {
      throw new Error('P1-5 실패: 저속 반사값 이상 (' + wallEnemy.knock.x + ', 기대 -50)');
    }
    if (wallEnemy.active && wallEnemy.hp !== hpLowBefore) {
      throw new Error('P1-5 실패: 최소 속도 미만인데 피해 발생');
    }
    console.log('OK P1-5 월드 경계 반사 + 속도 비례 피해');
  }

  // --- P1-3: 적↔적 충돌 — 피해 + 넉백 전달 + 페어 쿨다운 (PR #3 로직 회귀 가드) ---
  {
    const eA = main.spawnEnemy(1500, 1000, 'human');
    const eB = main.spawnEnemy(1500, 1000, 'human');
    eA.hp = 100; eB.hp = 100;
    slam(eA, 1500, 1000, 0, 0);
    slam(eB, 1560, 1000, -600, 0); // eB가 eA를 향해 600으로 접근
    main.processEnemyCollision(eA, eB); // 분리 전 접근 속도 캡처 (body.velocity 기준)
    eA.knock.set(0, 0);
    eB.knock.set(0, 0); // slam 관성 제거 — 순수 전달량만 단언
    main.onEnemyEnemy(eA, eB);
    const dmgExpected = (600 - 150) * 0.012; // 5.4
    const knockB = 600 * 0.45 * 0.7;         // 189 (피충돌측)
    const knockA = -600 * 0.45 * 0.3;        // -81 (충돌측 반동)
    if (eA.active && Math.abs(eA.hp - (100 - dmgExpected)) > 0.01) {
      throw new Error('P1-3 실패: eA 피해 (hp ' + eA.hp.toFixed(2) + ', 기대 ' + (100 - dmgExpected) + ')');
    }
    if (eB.active && Math.abs(eB.hp - (100 - dmgExpected)) > 0.01) {
      throw new Error('P1-3 실패: eB 피해 (hp ' + eB.hp.toFixed(2) + ')');
    }
    if (eA.active && Math.abs(eA.knock.x - knockA) > 0.01) {
      throw new Error('P1-3 실패: eA 넉백 전달 (' + eA.knock.x + ', 기대 ' + knockA + ')');
    }
    if (eB.active && Math.abs(eB.knock.x - knockB) > 0.01) {
      throw new Error('P1-3 실패: eB 넉백 전달 (' + eB.knock.x + ', 기대 ' + knockB + ')');
    }
    if (main.getEnemyPairCooldown(eA, eB) === 0) throw new Error('P1-3 실패: 페어 쿨다운 미설정');
    main.processEnemyCollision(eA, eB);
    main.onEnemyEnemy(eA, eB); // 쿨다운 내 재충돌
    if (eA.active && Math.abs(eA.hp - (100 - dmgExpected)) > 0.01) {
      throw new Error('P1-3 실패: 쿨다운 내 중복 피해');
    }
    console.log('OK P1-3 적↔적 피해 ' + dmgExpected + ' + 넉백 전달(' + knockB + '/' + knockA + ') + 쿨다운');
  }

  // --- P1-1: 플레이어 피격 — HP 감소, 무적 1.2초, 연속 피해 차단 ---
  {
    const hitEnemy = main.spawnEnemy(main.player.x + 600, main.player.y, 'human');
    main.physics.world.pause(); // 오버랩 콜백 차단: 직접 호출만 판정
    try {
      main.hp = 3;
      main.iframes = 0;
      const t0 = main.time.now;
      main.onPlayerHit(main.player, hitEnemy);
      if (main.hp !== 2) throw new Error('P1-1 실패: 첫 피격 후 HP ' + main.hp + ' (기대 2)');
      const iframeDur = main.iframes - t0;
      if (Math.abs(iframeDur - 1200) > 1) throw new Error('P1-1 실패: 무적 시간 ' + iframeDur + 'ms (기대 1200ms)');
      main.onPlayerHit(main.player, hitEnemy);
      if (main.hp !== 2) throw new Error('P1-1 실패: 무적 시간 중 연속 피해 차단 실패 (HP ' + main.hp + ')');
      await waitFor('무적 시간 경과', () => main.time.now >= main.iframes, 6000);
      main.onPlayerHit(main.player, hitEnemy);
      if (main.hp !== 1) throw new Error('P1-1 실패: 무적 해제 후 피격 미반영 (HP ' + main.hp + ')');
    } finally {
      main.physics.world.resume();
    }
    console.log('OK P1-1 플레이어 피격 (HP 3→2→2 차단→1, 무적 1200ms)');
  }

  // --- P1-4: 웨이브 클리어 → 강화 선택 → 효과 적용 → 다음 웨이브 ---
  {
    makeInvincible(main);
    const waveBefore = main.wave;
    const statsBefore = JSON.stringify(main.stats);
    let guard = 0;
    for (;;) {
      const alive = main.enemies.getChildren().filter((e) => e.active);
      if (alive.length === 0 || guard++ > 10) break;
      alive.forEach((e) => main.damageEnemy(e, 99999));
      await sleep(30);
    }
    await waitFor('웨이브 클리어 진입', () => main.selecting === true, 8000);
    await waitFor('강화 카드 3장 표시', () =>
      main.selectUi.filter((o) => o.input && o.depth === 203).length >= 3, 8000);
    const cards = main.selectUi.filter((o) => o.input && o.depth === 203);
    cards[0].emit('pointerdown');
    if (main.selecting !== false) throw new Error('P1-4 실패: 카드 선택 후 selecting 미해제');
    if (main.physics.world.isPaused) throw new Error('P1-4 실패: 선택 후 물리 재개 실패');
    if (main.wave !== waveBefore + 1) throw new Error('P1-4 실패: 웨이브 미진행 (' + waveBefore + '→' + main.wave + ')');
    if (main.enemies.getLength() === 0) throw new Error('P1-4 실패: 다음 웨이브 적 미스폰');
    if (JSON.stringify(main.stats) === statsBefore) throw new Error('P1-4 실패: 강화 효과 미적용');
    console.log('OK P1-4 웨이브 클리어 → 강화 적용 → 웨이브 ' + waveBefore + '→' + main.wave);
  }

  // --- P1-2: 게임 오버 — HP 0 진입, 물리 정지, 최고 기록 저장 ---
  {
    const goEnemy = main.enemies.getFirstAlive() ||
      main.spawnEnemy(main.player.x + 300, main.player.y, 'human');
    main.hp = 1;
    main.iframes = 0;
    main.onPlayerHit(main.player, goEnemy);
    if (main.over !== true) throw new Error('P1-2 실패: HP 0에서 게임 오버 미진입');
    if (!main.physics.world.isPaused) throw new Error('P1-2 실패: 게임 오버 후 물리 미정지');
    const savedBest = window.localStorage.getItem('sweep_best');
    if (savedBest !== String(main.wave)) {
      throw new Error('P1-2 실패: 최고 기록 미저장 (저장값 ' + savedBest + ', 웨이브 ' + main.wave + ')');
    }
    console.log('OK P1-2 게임 오버 진입 + 물리 정지 + 최고 기록 저장(' + savedBest + ' 웨이브)');
  }

  // --- DPR 변경 → 버퍼/카메라 동기화 → 원상 복구 ---
  const savedViewport = captureViewport(window);
  const zoomBefore = main.cameras.main.zoom;
  const widthBefore = game.scale.width;
  overrideViewport(window, { devicePixelRatio: 2, innerWidth: 700, innerHeight: 420 });
  window.dispatchEvent(new window.Event('resize'));
  await waitFor('DPR 반영(버퍼+카메라 줌)', () =>
    game.scale.width === 1400 && Math.abs(main.cameras.main.zoom - 2) < 0.001, 5000);
  console.log('OK DPR 전환: 버퍼 ' + widthBefore + '→' + game.scale.width + ', 줌 ' + zoomBefore + '→' + main.cameras.main.zoom);

  // HUD 무결성
  if (!main.gaugeG || !main.vignetteG) throw new Error('리사이즈 후 HUD 소실');
  if (main.hudPanel && main.hudPanel.width <= 0) throw new Error('HUD 패널 크기 미갱신');
  if (main.comboText && Math.abs(main.comboText.x - game.scale.width / 2) > 1) throw new Error('콤보 텍스트 미중앙 정렬');
  console.log('OK 리사이즈 후 HUD');

  restoreViewport(window, savedViewport);
  window.dispatchEvent(new window.Event('resize'));
  const restoredDpr = Math.min(2, window.devicePixelRatio || 1);
  const restoredW = Math.round(window.innerWidth * restoredDpr);
  await waitFor('뷰포트 원상 복구', () =>
    game.scale.width === restoredW && Math.abs(main.cameras.main.zoom - restoredDpr) < 0.001, 5000);
  console.log('OK 뷰포트 복구 (버퍼 ' + game.scale.width + ', 줌 ' + main.cameras.main.zoom + ')');

  // --- 재시작 (shutdown 경로: 리스너/트윈/월드 정리) ---
  main.scene.restart({ hardcore: true });
  // restart는 큐 처리되므로 새 init이 반영된 뒤(hardcore=true)까지 대기해야 이전 씬과 구별된다
  const main2 = await waitFor('재시작 완료', () => {
    const m = game.scene.getScene('main');
    return m && m.hardcore === true && m.player && m.player.active && m.wave >= 1 ? m : null;
  }, 20000);
  await sleep(300);
  console.log('OK 재시작 (hardcore, wave ' + main2.wave + ', hp ' + main2.hp + ')');

  // --- 플레이어가 기물에 막히는지 (수정 전: 통과) ---
  makeInvincible(main2);
  const crates = main2.props.getChildren().filter((p) => p.active && !p.fragile)
    .sort((a, b) => Phaser.Math.Distance.Between(a.x, a.y, main2.player.x, main2.player.y) -
                    Phaser.Math.Distance.Between(b.x, b.y, main2.player.x, main2.player.y));
  const nearProp = crates[0];
  if (nearProp) {
    main2.player.body.reset(nearProp.x - 60, nearProp.y);
    main2.keys.D.isDown = true;
    await waitFor('플레이어가 기물에 도달', () => nearProp.x - main2.player.x < 30, 3000);
    const fWall = game.loop.frame;
    await waitFor('기물에 밀며 추가 프레임 진행', () => game.loop.frame > fWall + 15, 4000);
    main2.keys.D.isDown = false;
    const dx = nearProp.x - main2.player.x;
    if (dx < 14) throw new Error('P1 실패: 플레이어가 기물을 통과함 (dx=' + dx.toFixed(0) + ')');
    console.log('OK 플레이어 기물 차단 (남은 거리 ' + dx.toFixed(0) + 'px)');
  } else {
    console.log('SKIP 플레이어 기물 차단 (파손되지 않은 상자 없음)');
  }

  // --- 대량 넉백 지속 프레임 스트레스 ---
  for (let i = 0; i < 3; i++) {
    const f0 = game.loop.frame;
    main2.enemies.children.iterate((e) => { if (e && e.active) main2.addKnockback(e, 400, -200); });
    await waitFor('스트레스 프레임 진행 #' + (i + 1), () => game.loop.frame > f0 + 40, 8000);
  }
  console.log('OK 대량 넉백 지속 프레임');

  if (errors.length) {
    console.log('\n=== 수집된 에러 ===');
    errors.forEach((e) => console.log(e));
    process.exit(1);
  }
  console.log('\nALL SMOKE TESTS PASSED');
  game.destroy(true);
  await sleep(200);
  process.exit(0);
}

main().catch((e) => {
  console.error('SMOKE TEST FAILED:', e && e.stack || e);
  if (errors.length) {
    console.log('\n=== 수집된 에러 ===');
    errors.forEach((x) => console.log(x));
  }
  process.exit(1);
});
