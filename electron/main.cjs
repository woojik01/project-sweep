/*
 * Project Sweep - Electron 메인 프로세스 (Phase 0)
 * - 오프라인 실행: 로컬 번들(dist/)만 로드. 외부 네트워크 요청이 없다.
 * - 파일 저장: userData/sweep_save.json (손상 대비 자동 백업 sweep_save.backup.json)
 */
'use strict';

const { app, BrowserWindow, Menu, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

let win = null;

function savePath() { return path.join(app.getPath('userData'), 'sweep_save.json'); }
function backupPath() { return path.join(app.getPath('userData'), 'sweep_save.backup.json'); }

function readText(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; }
}

/* 저장 텍스트 유효성: JSON 객체로 파싱되어야 저장 데이터로 인정한다.
   (파일이 존재해도 내용이 손상되면 백업으로 폴백해야 하기 때문) */
function isValidSaveText(text) {
  if (typeof text !== 'string' || text.trim() === '') return false;
  try {
    const obj = JSON.parse(text);
    return obj !== null && typeof obj === 'object';
  } catch (e) {
    return false;
  }
}

/* 저장 파일 읽기: 본 파일 -> (부재 또는 내용 손상 시) 백업 파일 */
ipcMain.on('sweep:storage:read', (event) => {
  let text = readText(savePath());
  if (!isValidSaveText(text)) text = readText(backupPath());
  event.returnValue = isValidSaveText(text) ? text : null;
});

/* 저장 파일 쓰기: 기존 파일을 백업으로 보존한 뒤 기록한다. */
ipcMain.on('sweep:storage:write', (event, json) => {
  try {
    if (typeof json !== 'string' || json.length > 1024 * 1024) {
      event.returnValue = { ok: false, error: 'invalid payload' };
      return;
    }
    const prev = readText(savePath());
    if (prev !== null) {
      try { fs.writeFileSync(backupPath(), prev); } catch (e) { /* 백업 실패는 치명 아님 */ }
    }
    fs.writeFileSync(savePath(), json);
    event.returnValue = { ok: true };
  } catch (err) {
    event.returnValue = { ok: false, error: String((err && err.message) || err) };
  }
});

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 820,
    minHeight: 520,
    backgroundColor: '#0b0d12',
    useContentSize: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.once('ready-to-show', () => { if (win) win.show(); });
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.on('closed', () => { win = null; });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null); // 게임 창에서 브라우저 메뉴 제거
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
