'use strict';
/** The one thing the page may ask of the launcher: who Steam says is playing (`net/billing.ts`). */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kcSteam', { ticket: () => ipcRenderer.invoke('kc:steam-ticket') });
