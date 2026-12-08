const coverHost = /(^|\.)(music\.126\.net|music\.163\.com)$/i;

export function setCover(art, cover, key = "0") {
  const lastDigit = Number(String(key).slice(-1));
  art.dataset.tone = String((lastDigit || 0) % 3);
  let source = "";
  if (typeof cover === "string" && cover) {
    try {
      const url = new URL(cover);
      if (url.protocol === "https:" && coverHost.test(url.hostname) && !url.username && !url.password && !url.port) {
        source = url.href;
      }
    } catch { /* Keep the built-in cover when the source URL is invalid. */ }
  }
  if (art.dataset.cover === source) return;
  art.dataset.cover = source;
  art.replaceChildren();
  if (!source) return;
  const image = document.createElement("img");
  image.alt = "";
  image.hidden = true;
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("load", () => { image.hidden = false; }, { once: true });
  image.addEventListener("error", () => image.remove(), { once: true });
  image.src = source;
  art.append(image);
}

export function artwork(track, cover, key = "0") {
  const art = document.createElement("span");
  art.className = "artwork";
  art.dataset.track = track;
  art.setAttribute("aria-hidden", "true");
  setCover(art, cover, key);
  return art;
}
