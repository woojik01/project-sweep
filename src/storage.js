/*
 * Project Sweep 저장 모듈 (Phase 0)
 *
 * 역할: 게임의 모든 영구 데이터(최고 기록, 설정)를 책임진다.
 * 게임 코드(game.js)는 이 모듈의 공개 API만 호출하며,
 * 파일·localStorage 등 저장 매체를 직접 조작하지 않는다.
 *
 * 백엔드:
 *  - Electron : 메인 프로세스가 관리하는 파일(userData/sweep_save.json) + 손상 대비 백업 파일
 *               (preload가 노출한 window.sweepNativeStorage 브리지 사용)
 *  - 브라우저 : localStorage 단일 키 'sweep_save_v1' (기존 브라우저 실행 방식 유지)
 *
 * 이전(마이그레이션): v1 데이터가 없으면 레거시 키('sweep_best', 'sweep_cfg')를 읽어
 * v1 구조로 승격해 저장한다. 브라우저에서는 레거시 키를 지우지 않아
 * 구버전(GitHub Pages 등)과의 호환을 유지한다.
 *
 * 데이터 형식 (version 1):
 * { "version": 1, "bestWave": 12, "settings": { "shake": true, "hitstop": true, "vibe": true } }
 */
'use strict';

var SAVE_VERSION = 1;
var BROWSER_KEY = 'sweep_save_v1';
var LEGACY_BEST_KEY = 'sweep_best';
var LEGACY_CFG_KEY = 'sweep_cfg';
var DEFAULT_SETTINGS = { shake: true, hitstop: true, vibe: true };

var backend = 'browser';   // 'electron' | 'browser' (load()에서 확정)
var state = null;          // 현재 메모리 상태 (항상 정규화된 v1 구조)
var lastError = null;      // 마지막 저장/읽기 오류 문자열 (게임 실행은 계속된다)

function hasNative() {
  return typeof window !== 'undefined' && !!window.sweepNativeStorage;
}

function defaultSave() {
  return { version: SAVE_VERSION, bestWave: 0, settings: Object.assign({}, DEFAULT_SETTINGS) };
}

function sanitizeSettings(s) {
  var out = Object.assign({}, DEFAULT_SETTINGS);
  if (s && typeof s === 'object') {
    ['shake', 'hitstop', 'vibe'].forEach(function (k) {
      if (typeof s[k] === 'boolean') out[k] = s[k];
    });
  }
  return out;
}

/* 알 수 없는 구조·타입을 걸러내 항상 v1 구조로 정규화한다. 손상 복구의 핵심. */
function sanitizeSave(obj) {
  if (!obj || typeof obj !== 'object') return null;
  var best = Number(obj.bestWave);
  if (!isFinite(best) || best < 0) best = 0;
  return { version: SAVE_VERSION, bestWave: Math.floor(best), settings: sanitizeSettings(obj.settings) };
}

function parseText(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  try {
    return sanitizeSave(JSON.parse(text));
  } catch (e) {
    lastError = 'parse failed: ' + e;
    return null;
  }
}

/* 레거시(sweep_best / sweep_cfg) 데이터 읽기 — 실패 시 조용히 null */
function readLegacy() {
  var best = 0, cfg = null, found = false;
  try {
    var rawBest = localStorage.getItem(LEGACY_BEST_KEY);
    if (rawBest !== null && rawBest !== '') {
      var n = Number(rawBest);
      if (isFinite(n) && n > 0) { best = Math.floor(n); found = true; }
    }
  } catch (e) { /* no-op */ }
  try {
    var rawCfg = localStorage.getItem(LEGACY_CFG_KEY);
    if (rawCfg) {
      cfg = sanitizeSettings(JSON.parse(rawCfg));
      found = true;
    }
  } catch (e) { /* 손상된 설정은 무시하고 기본값 */ }
  if (!found) return null;
  return { version: SAVE_VERSION, bestWave: best, settings: cfg || sanitizeSettings(null) };
}

function readBrowser() {
  try {
    return parseText(localStorage.getItem(BROWSER_KEY));
  } catch (e) {
    lastError = 'localStorage read failed: ' + e;
    return null;
  }
}

function readElectron() {
  try {
    var text = window.sweepNativeStorage.read(); // 메인 프로세스: 본 파일 → 손상/부재 시 백업 순서로 시도
    if (typeof text !== 'string' || text === '') return null;
    return parseText(text);
  } catch (e) {
    lastError = 'native read failed: ' + e;
    return null;
  }
}

function persist(save) {
  var json;
  try {
    json = JSON.stringify(save);
  } catch (e) {
    lastError = 'serialize failed: ' + e;
    return false;
  }
  try {
    if (backend === 'electron') {
      var res = window.sweepNativeStorage.write(json);
      if (!res || res.ok !== true) {
        lastError = (res && res.error) ? String(res.error) : 'native write failed';
        return false; // 메모리 상태는 유지: 다음 저장 시도에서 재기록
      }
    } else {
      localStorage.setItem(BROWSER_KEY, json);
    }
    lastError = null;
    return true;
  } catch (e) {
    lastError = 'write failed: ' + e;
    return false; // 저장 실패가 게임 실행을 중단시키지 않는다
  }
}

/* 공개 API — 게임 코드는 이 객체만 사용한다. */
var GameStore = {
  DATA_VERSION: SAVE_VERSION,
  backend: function () { return backend; },
  lastError: function () { return lastError; },

  /* 부팅 시 1회 호출. 레거시 마이그레이션 포함. 반환: {version, bestWave, settings} */
  load: function () {
    backend = hasNative() ? 'electron' : 'browser';
    var loaded = backend === 'electron' ? readElectron() : readBrowser();
    if (!loaded) loaded = readLegacy();
    state = loaded ? sanitizeSave(loaded) : defaultSave();
    persist(state); // 마이그레이션 결과 또는 기본값을 즉시 기록
    return JSON.parse(JSON.stringify(state));
  },

  getBest: function () { return state ? state.bestWave : 0; },

  setBest: function (wave) {
    if (!state) return 0;
    var v = Math.floor(Number(wave));
    if (isFinite(v) && v > state.bestWave) {
      state.bestWave = v;
      persist(state);
    }
    return state.bestWave;
  },

  resetBest: function () {
    if (!state) return;
    state.bestWave = 0;
    persist(state);
  },

  getSettings: function () {
    return Object.assign({}, state ? state.settings : DEFAULT_SETTINGS);
  },

  saveSettings: function (cfg) {
    if (!state) return false;
    state.settings = sanitizeSettings(cfg);
    return persist(state);
  }
};

export { GameStore };
