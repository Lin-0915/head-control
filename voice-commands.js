// Vosk uses spaces as word boundaries. Keep useful segmentations for the
// limited vocabulary of the offline Mandarin model.
const commands = [
  { command: "next", label: "下一首", phrases: ["下一首", "下 一首", "下一 首", "下 一 首", "下一曲", "下 一 曲"] },
  { command: "previous", label: "上一首", phrases: ["上一首", "上 一首", "上一 首", "上 一 首", "上一曲", "上 一 曲"] },
  { command: "pause", label: "暂停", phrases: ["暂停", "暂停 播放"] },
  { command: "play", label: "继续播放", phrases: ["播放", "继续", "继续 播放", "恢复 播放"] },
  { command: "volume-change", value: 0.1, label: "调高音量", phrases: ["音量 大 一点", "音量 大一点", "调高 音量", "大声 一点", "大声一点"] },
  { command: "volume-change", value: -0.1, label: "调低音量", phrases: ["音量 小 一点", "音量 小一点", "调低 音量", "小声 一点", "小声一点"] },
  { command: "volume", value: 0, label: "静音", phrases: ["静音"] },
  { command: "volume", value: 0.5, label: "音量一半", phrases: ["音量 一半", "音量 一 半"] },
  { command: "seek-relative", value: 5, label: "快进五秒", phrases: ["快进 五 秒", "快进 五秒"] },
  { command: "seek-relative", value: -5, label: "往回五秒", phrases: ["往回 五 秒", "往回 五秒", "往 回 五 秒", "后退 五 秒", "快 退 五 秒"] },
  { command: "play-mode", value: "repeat-one", label: "单曲循环", phrases: ["单曲 循环", "单 曲 循环", "单曲循环"] },
  { command: "play-mode", value: "shuffle", label: "随机播放", phrases: ["随机 播放", "随机播放"] },
  { command: "play-mode", value: "sequential", label: "顺序播放", phrases: ["顺序 播放", "按 顺序 播放"] },
  { command: "favorite", label: "收藏这首", phrases: ["收藏 这 首", "收藏 这首", "收藏 这 首歌", "收藏 当前 歌曲", "收藏"] },
  { command: "unfavorite", label: "取消收藏", phrases: ["取消 收藏", "取消收藏"] },
  { command: "enqueue", label: "加入待播", phrases: ["加入 待播", "加入 待 播", "加入 播放 列表", "加入 队列"] },
  { command: "queue-open", label: "打开待播列表", phrases: ["打开 待播 列表", "打开 待 播 列表", "打开 播放 列表", "打开 队列"] },
  { command: "queue-close", label: "关闭待播列表", phrases: ["关闭 待播 列表", "关闭 待 播 列表", "关闭 播放 列表", "关闭 队列"] },
  { command: "view", value: "library", label: "打开本地音乐", phrases: ["打开 本地 音乐", "打开 本地音乐", "返回 首页"] },
  { command: "view", value: "playing", label: "打开正在播放", phrases: ["打开 正在 播放", "打开 播放 页面"] },
  { command: "view", value: "favorites", label: "打开我的收藏", phrases: ["打开 我的 收藏", "打开 我 的 收藏", "打开 收藏"] },
  { command: "view", value: "controls", label: "打开识别控制", phrases: ["打开 识别 控制", "打开 识别 设置"] },
  { command: "play-library", label: "播放全部", phrases: ["播放 全部", "播放 所有 歌曲"] },
  { command: "play-title", value: "云层", label: "播放云层", phrases: ["播放 云层", "播放 云 层"] },
  { command: "play-title", value: "晨光", label: "播放晨光", phrases: ["播放 晨光", "播放 晨 光"] },
  { command: "play-title", value: "夜行", label: "播放夜行", phrases: ["播放 夜行", "播放 夜 行"] },
  { command: "smart-wake", label: "智能点歌", phrases: ["智能 点歌", "智能 点 歌", "智 能 点 歌", "智能点歌"] },
];

const normalize = (phrase) => phrase.replace(/[\s，。！、,.!？?]/g, "").trim();
const byPhrase = new Map();
const grammarPhrases = new Set(["[unk]"]);
for (const { phrases, ...action } of commands) {
  for (const phrase of phrases) {
    grammarPhrases.add(phrase);
    byPhrase.set(normalize(phrase), action);
  }
}

export const voiceGrammar = JSON.stringify([...grammarPhrases]);

export function matchVoiceCommand(text) {
  return byPhrase.get(normalize(text));
}
