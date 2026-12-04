// The only bridge between Noti's pages and the app.
const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('noti', {
    on: (channel, callback) => ipcRenderer.on(channel, (_event, value) => callback(value)),
    send: (channel, value) => ipcRenderer.send(channel, value),
    invoke: (channel, value) => ipcRenderer.invoke(channel, value),
});
