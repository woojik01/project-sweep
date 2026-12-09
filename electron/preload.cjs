/*
 * Project Sweep - preload (Phase 0)
 * 렌더러에 파일 저장 브리지만 노출한다. Node API는 노출하지 않는다.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sweepNativeStorage', {
  read: () => ipcRenderer.sendSync('sweep:storage:read'),
  write: (json) => ipcRenderer.sendSync('sweep:storage:write', json)
});
