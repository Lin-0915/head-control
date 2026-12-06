# 点头电台

一个可以选择头势、手势或语音切歌的本地播放器。三种模式共用同一歌单。

## 启动

在 `head-control` 目录打开 PowerShell。首次运行时用 Python 3 下载识别依赖，再启动静态页面：

```powershell
python .\prepare_inputs.py
python -m http.server 8765 --bind 127.0.0.1
```

用 Edge 或 Chrome 打开 [本地页面](http://127.0.0.1:8765/)。先点击「播放」，然后选择切歌方式，开启相应的摄像头或麦克风。

| 模式 | 上一首 | 下一首 | 使用方式 |
| --- | --- | --- | --- |
| 头势 | 点一下头再回正 | 左右摇头 | 开启摄像头后按界面提示校准 |
| 手势 | 拇指向下 | 拇指向上 | 保持约半秒，切歌后放下手再做下一次 |
| 语音 | 说「上一首」 | 说「下一首」 | 开启麦克风，看到「正在聆听」后说口令，再停顿一下 |

三段音轨是仓库内的原创合成样例。曲目结束后会停在当前曲目，等待下一次主动切换。

## 提前准备离线演示

首次下载后，可以离线运行。生成的 `vendor/` 可连同项目复制到演示电脑。它被 Git 忽略，克隆后需要重新执行准备脚本。摄像头和麦克风数据在浏览器内处理。切换模式会停止上一种识别，并关闭它使用的摄像头或麦克风。

## 检查一个完整流程

| 操作 | 预期 |
| --- | --- |
| 点击「上一首」或「下一首」 | 歌名和音频向对应方向切换 |
| 左右摇一次头 | 转到另一侧时切下一首，识别切歌计数加一 |
| 点一下头并回正 | 切上一首，识别切歌计数加一 |
| 只转向一侧再回正，或长时间低头 | 保持当前歌曲 |
| 动作做到一半离开画面，再回到原位 | 未完成的动作被清掉 |
| 手势模式中连续保持拇指向上 | 只切一次下一首 |
| 语音模式中说「上一首」，然后停顿 | 切上一首，显示最近识别的口令 |
| 从语音切回头势 | 麦克风停止，按按钮开启摄像头 |

如果误触频繁，优先把摄像头摆正并重新校准，再看两种偏差读数。完成一次切歌后有短暂冷却，动作回到原位才会恢复识别。阈值位于 `gestures.js`。

## 代码

- `player.js` 管理本地歌单和播放。
- `gestures.js` 区分点头和摇头，输出上一首或下一首事件。
- `head.js` 管理摄像头和头势校准，`hand.js` 管理拇指手势的持续时间和去重。手势识别优先交给 `hand-worker.js` 在后台处理，摄像头预览独立更新。
- `voice.js` 与 `voice-capture.js` 在浏览器本地识别语音口令。
- `main.js` 切换识别模式，将方向指令连到播放器。

参考 [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker?tab=Web)、[Gesture Recognizer](https://developers.google.com/edge/mediapipe/solutions/vision/gesture_recognizer?tab=Web)、[Camerastein 的头部几何比例实现](https://github.com/andyed/camerastein/blob/main/js/tasks-vision/face-feature-channel.js)、[Vosk Browser](https://github.com/ccoreilly/vosk-browser) 和 [Vosk 中文模型](https://alphacephei.com/vosk/models)。
