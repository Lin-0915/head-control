"""Prepare the local models for all three player modes."""

from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import PurePosixPath
import tarfile
from zipfile import ZipFile

from prepare_camera import VENDOR, download, main as prepare_camera


HAND_MODELS = (
    "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/"
    "gesture_recognizer/float16/1/gesture_recognizer.task",
    "https://huggingface.co/litert-community/MediaPipe-GestureRecognizer/"
    "resolve/main/gesture_recognizer.task",
)
VOSK_SCRIPT = "https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js"
VOSK_ALTERNATE = "https://unpkg.com/vosk-browser@0.0.8/dist/vosk.js"
VOICE_MODEL = "https://alphacephei.com/vosk/models/vosk-model-small-cn-0.22.zip"


def save_if_missing(name, sources):
    path = VENDOR / name
    if not path.is_file():
        print(f"下载 {name}…", flush=True)
        payload = download(sources)
        temporary = path.with_suffix(path.suffix + ".part")
        temporary.write_bytes(payload)
        temporary.replace(path)


def prepare_voice_model():
    output = VENDOR / "voice-cn.tar.gz"
    if output.is_file():
        return
    print("下载本地中文语音模型…", flush=True)
    source = download((VOICE_MODEL,))
    temporary = output.with_suffix(".gz.part")
    # vosk-browser expects a tar archive with one top-level model directory.
    with ZipFile(BytesIO(source)) as archive, tarfile.open(temporary, "w:gz", compresslevel=3) as bundle:
        for entry in archive.infolist():
            path = PurePosixPath(entry.filename)
            if path.is_absolute() or ".." in path.parts:
                raise ValueError("模型包包含无效路径。")
            info = tarfile.TarInfo(path.as_posix())
            if entry.is_dir():
                info.type = tarfile.DIRTYPE
                info.mode = 0o755
                bundle.addfile(info)
            else:
                info.size = entry.file_size
                with archive.open(entry) as data:
                    bundle.addfile(info, data)
    temporary.replace(output)


def main():
    VENDOR.mkdir(exist_ok=True)
    if not (VENDOR / "vision_bundle.mjs").is_file() or not (VENDOR / "face_landmarker.task").is_file():
        prepare_camera()
    with ThreadPoolExecutor(max_workers=3) as pool:
        work = [
            pool.submit(save_if_missing, "gesture_recognizer.task", HAND_MODELS),
            pool.submit(save_if_missing, "vosk.js", (VOSK_SCRIPT, VOSK_ALTERNATE)),
            pool.submit(prepare_voice_model),
        ]
        for task in work:
            task.result()
    print(f"三种控制模式的本地依赖已准备好：{VENDOR}", flush=True)


if __name__ == "__main__":
    main()
