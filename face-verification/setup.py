"""Install the local verifier and the pinned face models."""

import hashlib
from pathlib import Path
import subprocess
from urllib.request import urlopen
import venv


RUNTIME = Path(__file__).resolve().parent / '.runtime'
ZOO_REV = '48b10fa505aeb51fbd127fc60a5c660040e823b7'
MINIFAS_URL = ('https://huggingface.co/garciafido/minifasnet-v2-anti-spoofing-onnx/resolve/'
               'd29c87568ca9b5662da803b10f217c4db20b142b')
MODELS = {
    'face_detection_yunet/face_detection_yunet_2023mar.onnx':
        '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
    'face_recognition_sface/face_recognition_sface_2021dec.onnx':
        '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
}


def download(url):
    with urlopen(url, timeout=60) as response:
        return response.read()


def install_model(filename, checksum, url, license_name, license_url):
    target = RUNTIME / filename
    if not target.exists() or hashlib.sha256(target.read_bytes()).hexdigest() != checksum:
        weights = download(url)
        if hashlib.sha256(weights).hexdigest() != checksum:
            raise ValueError(f'Unexpected checksum for {filename}')
        target.write_bytes(weights)
    license_path = RUNTIME / license_name
    if not license_path.exists():
        license_path.write_bytes(download(license_url))


def main():
    python = RUNTIME / 'bin' / 'python'
    if not python.exists():
        venv.create(RUNTIME, with_pip=True)
    subprocess.run([
        str(python), '-m', 'pip', 'install', '--no-cache-dir', '--only-binary=:all:',
        'opencv-python-headless==4.13.0.92',
    ], check=True)

    install_model(
        'minifasnet_v2.onnx',
        'd7b3cd9ba8a7ceb13baa8c4720902e27ca3112eff52f926c08804af6b6eecc7b',
        f'{MINIFAS_URL}/minifasnet_v2.onnx', 'minifasnet_v2.LICENSE', f'{MINIFAS_URL}/LICENSE',
    )
    for model, checksum in MODELS.items():
        directory, filename = model.split('/')
        install_model(
            filename, checksum,
            f'https://media.githubusercontent.com/media/opencv/opencv_zoo/{ZOO_REV}/models/{model}',
            f'{directory}.LICENSE',
            f'https://raw.githubusercontent.com/opencv/opencv_zoo/{ZOO_REV}/models/{directory}/LICENSE',
        )


if __name__ == '__main__':
    main()
