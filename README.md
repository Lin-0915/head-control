# 点头电台

左右摇头切下一首，点一下头切上一首。摄像头识别与播放控制相互独立，手动按钮和头势共用播放器的切歌逻辑。

## 启动

在 `head-control` 目录打开 PowerShell。用 Python 3 启动静态页面：

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

用 Edge 或 Chrome 打开 [本地页面](http://127.0.0.1:8000/)。点击「播放」，再点击「开启摄像头」并授权。

1. 自然坐直，保持约一秒。看到第二步提示时，稍微低一下头再回到原来的位置。
2. 状态变为「识别中」后，向一侧摇头，再转向另一侧。到达另一侧时切下一首，回到原位后可做下一次动作。
3. 轻轻点一下头再回到原位，歌曲向后切换一首。更换机位时可重新校准。

三段音轨是仓库内的原创合成样例。曲目结束后会停在当前曲目，等待下一次主动切换。

## 提前准备离线演示

首次启用摄像头时，页面默认从外部下载 MediaPipe SDK 和模型。如果比赛现场网络有限，在可以访问依赖的网络上提前执行：

```powershell
python .\prepare_camera.py
```

生成的 `vendor/` 会自动被优先使用，可以连同项目复制到演示电脑。它被 Git 忽略，同学克隆后可以各自下载。摄像头画面在浏览器内处理，应用不会保存画面，也不请求麦克风。

## 检查一个完整流程

| 操作 | 预期 |
| --- | --- |
| 点击「上一首」或「下一首」 | 歌名和音频向对应方向切换 |
| 左右摇一次头 | 转到另一侧时切下一首，手势切歌计数加一 |
| 点一下头并回正 | 切上一首，手势切歌计数加一 |
| 只转向一侧再回正，或长时间低头 | 保持当前歌曲 |
| 动作做到一半离开画面，再回到原位 | 未完成的动作被清掉 |

如果误触频繁，优先把摄像头摆正并重新校准，再看两种偏差读数。完成一次切歌后有短暂冷却，动作回到原位才会恢复识别。阈值位于 `gestures.js`。

## 代码

- `player.js` 管理本地歌单和播放。
- `gestures.js` 区分点头和摇头，输出上一首或下一首事件。
- `head.js` 管理摄像头、MediaPipe 与现场校准。
- `main.js` 将按钮和手势连到播放器，更新页面反馈。

参考 [MediaPipe Face Landmarker Web 指南](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker?tab=Web) 和 [Camerastein 的头部几何比例实现](https://github.com/andyed/camerastein/blob/main/js/tasks-vision/face-feature-channel.js)。
