const viewNames = {
  library: "本地音乐",
  playing: "正在播放",
  favorites: "我的收藏",
  search: "搜索结果",
  playlists: "我的歌单",
  playlist: "歌单详情",
  profile: "我的",
  controls: "识别控制",
};

const byId = (id) => document.getElementById(id);
const queue = byId("queue");
const queueToggle = byId("queue-toggle");
const mobile = document.documentElement.hasAttribute("data-mobile");
const app = document.querySelector(".app");
const mobileBack = byId("mobile-back");
const scrim = byId("queue-scrim");

export function setQueueOpen(open) {
  const restoreFocus = !open && queue.contains(document.activeElement);
  queue.hidden = !open;
  if (mobile) scrim.hidden = !open;
  queueToggle.setAttribute("aria-expanded", String(open));
  queueToggle.setAttribute("aria-label", open ? "关闭待播列表" : "打开待播列表");
  if (restoreFocus) queueToggle.focus();
}

export function showView(view, { fromHistory = false } = {}) {
  for (const name of Object.keys(viewNames)) byId(`${name}-view`).hidden = name !== view;
  app.dataset.view = view;
  byId("view-name").textContent = viewNames[view];
  for (const button of document.querySelectorAll(".navigation [data-view-target]")) {
    if (button.dataset.viewTarget === view) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  if (mobile) {
    const tab = ["favorites", "playlists", "playlist"].includes(view) ? "profile" : view;
    for (const button of document.querySelectorAll(".mobile-navigation button")) {
      if (button.dataset.viewTarget === tab) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    mobileBack.hidden = view !== "playing";
    if (!fromHistory && history.state?.radioView !== view) history.pushState({ radioView: view }, "");
  }
  document.querySelector(".content").scrollTop = 0;
  setQueueOpen(false);
}

for (const button of document.querySelectorAll("[data-view-target]")) {
  button.addEventListener("click", () => showView(button.dataset.viewTarget));
}
queueToggle.addEventListener("click", () => setQueueOpen(queue.hidden));
byId("close-queue").addEventListener("click", () => setQueueOpen(false));
if (mobile) {
  history.replaceState({ radioView: "library" }, "");
  window.addEventListener("popstate", (event) => showView(event.state?.radioView ?? "library", { fromHistory: true }));
  mobileBack.addEventListener("click", () => history.back());
  scrim.addEventListener("click", () => setQueueOpen(false));
}
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !queue.hidden) setQueueOpen(false);
});
