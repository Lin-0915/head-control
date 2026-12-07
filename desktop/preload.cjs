const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("netease", {
  status: () => ipcRenderer.invoke("netease:status"),
  begin: () => ipcRenderer.invoke("netease:begin"),
  poll: () => ipcRenderer.invoke("netease:poll"),
  cancel: () => ipcRenderer.invoke("netease:cancel"),
  logout: () => ipcRenderer.invoke("netease:logout"),
  search: (keywords, kind) => ipcRenderer.invoke("netease:search", keywords, kind),
  myPlaylists: (offset) => ipcRenderer.invoke("netease:myPlaylists", offset),
  playlist: (id, offset) => ipcRenderer.invoke("netease:playlist", { id, offset }),
  importPlaylist: (input) => ipcRenderer.invoke("netease:importPlaylist", input),
  subscribePlaylist: (id, subscribe) => ipcRenderer.invoke("netease:subscribePlaylist", { id, subscribe }),
  resolve: (id) => ipcRenderer.invoke("netease:resolve", id),
});
