"""Download local MediaPipe assets for a presentation without internet."""

from io import BytesIO
from pathlib import Path, PurePosixPath
import tarfile
from urllib.error import URLError
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parent
VENDOR = ROOT / "vendor"
PACKAGE_URL = (
    "https://registry.npmjs.org/@mediapipe/tasks-vision/-/"
    "tasks-vision-0.10.32.tgz"
)
MODEL_URLS = (
    "https://storage.googleapis.com/mediapipe-models/face_landmarker/"
    "face_landmarker/float16/1/face_landmarker.task",
    "https://huggingface.co/litert-community/MediaPipe-FaceLandmarker/"
    "resolve/main/face_landmarker.task",
)


def download(urls):
    for url in urls:
        try:
            with urlopen(url, timeout=20) as response:
                return response.read()
        except (OSError, URLError) as error:
            print(f"下载失败 {url} ({error})", flush=True)
    raise SystemExit("无法下载摄像头依赖。请换用可访问 npm 和模型源的网络后重试。")


def read_package(payload):
    files = {}
    with tarfile.open(fileobj=BytesIO(payload), mode="r:gz") as package:
        for member in package.getmembers():
            path = PurePosixPath(member.name)
            bundle = member.name == "package/vision_bundle.mjs"
            wasm = path.parent == PurePosixPath("package/wasm") and path.suffix in {".js", ".wasm"}
            if member.isfile() and (bundle or wasm):
                with package.extractfile(member) as source:
                    files[path.relative_to("package")] = source.read()
    if PurePosixPath("vision_bundle.mjs") not in files or not any(
        path.suffix == ".wasm" for path in files
    ):
        raise SystemExit("下载的 MediaPipe 软件包缺少识别组件。")
    return files


def main():
    print("下载 MediaPipe Web SDK…", flush=True)
    assets = read_package(download((PACKAGE_URL,)))
    print("下载 Face Landmarker 模型…", flush=True)
    model = download(MODEL_URLS)
    for name, content in assets.items():
        path = VENDOR.joinpath(*name.parts)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    (VENDOR / "face_landmarker.task").write_bytes(model)
    print(f"本地摄像头依赖已保存到 {VENDOR}", flush=True)


if __name__ == "__main__":
    main()
