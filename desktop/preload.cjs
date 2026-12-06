const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("netease", {
  status: () => ipcRenderer.invoke("netease:status"),
  begin: () => ipcRenderer.invoke("netease:begin"),
  poll: () => ipcRenderer.invoke("netease:poll"),
  cancel: () => ipcRenderer.invoke("netease:cancel"),
  logout: () => ipcRenderer.invoke("netease:logout"),
  search: (keywords) => ipcRenderer.invoke("netease:search", keywords),
  resolve: (id) => ipcRenderer.invoke("netease:resolve", id),
});
