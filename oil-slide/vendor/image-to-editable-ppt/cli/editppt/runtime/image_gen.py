#!/usr/bin/env python3
"""Generate and edit images through the user's explicitly configured Images API."""
import argparse
import base64
from contextlib import ExitStack
from io import BytesIO
import json
import mimetypes
import os
from pathlib import Path
import sys
import tempfile
from urllib.parse import urlsplit


def read_channel(model_override=None):
    home = Path.home()
    if os.name == "nt":
        root = Path(os.environ.get("APPDATA") or home / "AppData/Roaming")
    else:
        root = Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")
    path = root / "oil-slide/image-channel.json"
    if path.exists():
        config = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(config, dict):
            raise ValueError("Invalid image-channel.json")
        url = config.get("baseUrl", "")
        model = config.get("model", "")
        key = config.get("apiKey", "")
        if model_override and model_override != model:
            raise ValueError("Model differs from the saved image channel. Update it in 生图设置.")
    else:
        url = os.getenv("OPENAI_BASE_URL", "")
        model = model_override or os.getenv("CODEX_PPT_IMAGE_MODEL") or os.getenv("IMAGE_TO_EDITABLE_PPT_IMAGE_MODEL", "")
        key = os.getenv("OPENAI_API_KEY", "")
        if not url:
            from runtime_env import config_path, read_config_file
            if config_path().is_file():
                legacy = read_config_file(config_path())
                url = legacy.get("OPENAI_BASE_URL", "")
                model = model_override or legacy.get("IMAGE_TO_EDITABLE_PPT_IMAGE_MODEL", "")
                key = legacy.get("OPENAI_API_KEY", "")
    if not url or not model:
        raise ValueError("请先在 Oil Slide → 生图设置填写 Base URL 和模型名，或设置 OPENAI_BASE_URL 和 CODEX_PPT_IMAGE_MODEL。")
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("Base URL must be an HTTP(S) API root without embedded credentials, query or fragment.")
    return url.rstrip("/"), model, key


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("command", choices=["generate", "edit"])
    prompt = p.add_mutually_exclusive_group(required=True)
    prompt.add_argument("--prompt")
    prompt.add_argument("--prompt-file", type=Path)
    p.add_argument("--model", help="Model alias for environment-only configuration")
    p.add_argument("--size", default="auto")
    p.add_argument("--quality", default="auto")
    p.add_argument("--image", action="append", type=Path, default=[])
    p.add_argument("--mask", type=Path)
    p.add_argument("--background")
    p.add_argument("--timeout", type=float, default=600)
    p.add_argument("--out", type=Path, default=Path("output/imagegen/output.png"))
    p.add_argument("--force", action="store_true")
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args(argv)
    try:
        url, model, key = read_channel(a.model)
        endpoint = url + ("/images/edits" if a.command == "edit" else "/images/generations")
        if (a.command == "edit") != bool(a.image) or (a.mask and not a.image):
            raise ValueError("Use edit with --image for every reference; masks require an edit.")
        text = a.prompt_file.read_text(encoding="utf-8") if a.prompt_file else a.prompt
        if not text.strip() or a.timeout <= 0:
            raise ValueError("A prompt and a positive timeout are required.")
        data = dict(model=model, prompt=text, size=a.size, quality=a.quality)
        if a.background:
            data["background"] = a.background
        if a.dry_run:
            print(json.dumps({"endpoint": endpoint, "model": model, "references": len(a.image)}))
            return 0
        formats = {".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".webp": "WEBP"}
        fmt = formats.get(a.out.suffix.lower())
        if not fmt or (a.out.exists() and not a.force):
            raise ValueError("Use a new PNG, JPEG or WebP output path, or pass --force.")
        import requests
        from PIL import Image
        with ExitStack() as stack:
            files = []
            for field, img in [("image[]" if len(a.image) > 1 else "image", img) for img in a.image] + ([("mask", a.mask)] if a.mask else []):
                mime = mimetypes.guess_type(img.name)[0] or "application/octet-stream"
                files.append((field, (img.name, stack.enter_context(img.open("rb")), mime)))
            body = dict(data=data, files=files) if files else dict(json=data)
            headers = {"Authorization": "Bearer " + key} if key else {}
            resp = requests.post(endpoint, headers=headers, timeout=a.timeout, allow_redirects=False, **body)
        if not 200 <= resp.status_code < 300:
            raise ValueError(f"生图渠道返回 HTTP {resp.status_code}，请检查地址、密钥、模型名及 Images API 支持情况。")
        item = resp.json()["data"][0]
        if item.get("b64_json"):
            raw = base64.b64decode(item["b64_json"], validate=True)
        elif item.get("url") and urlsplit(item["url"]).scheme in ("http", "https"):
            # Provider-hosted result URLs may point to a CDN. Never forward the channel key.
            result = requests.get(item["url"], timeout=a.timeout)
            if result.status_code != 200:
                raise ValueError(f"下载渠道返回的图片失败（HTTP {result.status_code}）")
            raw = result.content
        else:
            raise ValueError("The channel returned neither b64_json nor an image URL.")
        a.out.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=a.out.parent) as temp:
            fresh = Path(temp) / "image"
            with Image.open(BytesIO(raw)) as image:
                image.load()
                if image.format == fmt:
                    fresh.write_bytes(raw)
                else:
                    if fmt == "JPEG":
                        image = image.convert("RGB")
                    image.save(fresh, format=fmt)
            if a.force:
                fresh.replace(a.out)
            else:
                os.link(fresh, a.out)
        print(a.out)
        return 0
    except (OSError, ValueError, KeyError, IndexError, TypeError, ImportError) as exc:
        # Requests exceptions may include signed URLs. Print only their category.
        message = type(exc).__name__ if type(exc).__module__.startswith("requests") else str(exc)
        print(f"Image channel: {message}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
