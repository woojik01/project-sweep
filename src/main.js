/*
 * Vite 진입점 (Phase 0)
 * - Phaser 3.80.1을 번들에서 로드해 window.Phaser로 노출한다 (CDN 로딩 제거).
 * - 기존 game.js는 전역 Phaser를 참조하므로, 노출 후 동적으로 실행한다 (게임 로직 무변경).
 * - 저장 모듈(GameStore)을 전역으로 노출해 game.js가 저장 매체를 직접 만지지 않게 한다.
 */
import Phaser from 'phaser';
import { GameStore } from './storage.js';

window.Phaser = Phaser;
window.GameStore = GameStore;

import('../game.js');
