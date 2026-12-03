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


def checked_channel(url, model, key):
    if not isinstance(url, str) or not isinstance(model, str) or not url.strip() or not model.strip():
        raise ValueError("请先在 Oil Slide → 生图设置选择默认模型，或设置 OPENAI_BASE_URL 和 CODEX_PPT_IMAGE_MODEL。")
    if not isinstance(key, str) or any(char in key for char in "\r\n"):
        raise ValueError("Invalid image provider key configuration.")
    parts = urlsplit(url.strip())
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("Base URL must be an HTTP(S) API root without embedded credentials, query or fragment.")
    return url.strip().rstrip("/"), model.strip(), key.strip()


def read_channels(model_override=None):
    home = Path.home()
    if os.name == "nt":
        root = Path(os.environ.get("APPDATA", "").strip() or home / "AppData/Roaming")
    else:
        root = Path(os.environ.get("XDG_CONFIG_HOME", "").strip() or home / ".config")
    path = root / "oil-slide/image-channel.json"
    if path.exists():
        config = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(config, dict):
            raise ValueError("Invalid image-channel.json")
        if config.get("version") == 2:
            by_id = {channel["id"]: channel for channel in config["channels"]}
            order = []
            for ref in config["routes"]:
                channel = by_id[ref["channelId"]]
                if ref["model"] not in channel["models"]:
                    raise ValueError("The image order references an unconfigured model.")
                route = checked_channel(channel["baseUrl"], ref["model"], channel.get("apiKey", ""))
                if route not in order:
                    order.append(route)
            if not order:
                raise ValueError("请先在 Oil Slide → 生图设置选择默认模型。")
        else:
            order = [checked_channel(config.get("baseUrl"), config.get("model"), config.get("apiKey", ""))]
        if model_override and model_override != order[0][1]:
            raise ValueError("Model differs from the saved default. Update it in 生图设置.")
        return order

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
    return [checked_channel(url, model, key)]


def read_channel(model_override=None):
    return read_channels(model_override)[0]


class ProviderUnavailable(Exception):
    """Another configured model may be able to handle this request."""


def post_image(url, endpoint, model, key, data, args):
    import requests
    attachments = []
    if args.image:
        field = "image[]" if len(args.image) > 1 else "image"
        attachments.extend((field, image) for image in args.image)
    if args.mask:
        attachments.append(("mask", args.mask))

    # Reopen inputs per attempt so a backup gets the same reference bytes and mask.
    with ExitStack() as stack:
        files = []
        for field, image in attachments:
            mime = mimetypes.guess_type(image.name)[0] or "application/octet-stream"
            files.append((field, (image.name, stack.enter_context(image.open("rb")), mime)))
        body = {"data": dict(data, model=model), "files": files} if files else {"json": dict(data, model=model)}
        headers = {"Authorization": "Bearer " + key} if key else {}
        try:
            response = requests.post(url + endpoint, headers=headers, timeout=args.timeout, allow_redirects=False, **body)
        except (requests.ConnectionError, requests.Timeout) as exc:
            raise ProviderUnavailable(type(exc).__name__) from None

    if 200 <= response.status_code < 300:
        return response
    try:
        error = response.json().get("error", {})
        code = error.get("code") if isinstance(error, dict) else None
    except (ValueError, AttributeError):
        code = None
    status = response.status_code
    if code in ("content_policy_violation", "moderation_blocked", "safety_violation"):
        raise ValueError(f"生图请求被渠道内容策略拒绝（HTTP {status}）。")
    if status in (401, 402, 403, 404, 405, 408, 410, 429, 502, 503, 504, 500) or code in (
        "model_not_found", "model_not_available", "model_not_supported", "unsupported_model",
        "deployment_not_found", "insufficient_quota", "rate_limit_exceeded",
    ):
        raise ProviderUnavailable(f"HTTP {status}")
    raise ValueError(f"生图渠道返回 HTTP {status}，请检查请求参数和 Images API 支持情况。")


def request_image(routes, endpoint, data, args):
    for index, (url, model, key) in enumerate(routes):
        try:
            return post_image(url, endpoint, model, key, data, args)
        except ProviderUnavailable as exc:
            if index == len(routes) - 1:
                detail = "所有已配置的生图模型均不可用" if index else "生图渠道不可用"
                raise ValueError(f"{detail}（{exc}）。请检查渠道状态与模型配置。") from None
            next_model = routes[index + 1][1]
            print(f"生图模型 {model} 不可用（{exc}），切换到备用模型 {next_model}。", file=sys.stderr)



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
        routes = read_channels(a.model)
        endpoint = "/images/edits" if a.command == "edit" else "/images/generations"
        if (a.command == "edit") != bool(a.image) or (a.mask and not a.image):
            raise ValueError("Use edit with --image for every reference; masks require an edit.")
        text = a.prompt_file.read_text(encoding="utf-8") if a.prompt_file else a.prompt
        if not text.strip() or a.timeout <= 0:
            raise ValueError("A prompt and a positive timeout are required.")
        data = dict(prompt=text, size=a.size, quality=a.quality)
        if a.background:
            data["background"] = a.background
        if a.dry_run:
            url, model, _ = routes[0]
            print(json.dumps({"endpoint": url + endpoint, "model": model, "references": len(a.image),
                              "backup_models": [route[1] for route in routes[1:]]}))
            return 0
        formats = {".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".webp": "WEBP"}
        fmt = formats.get(a.out.suffix.lower())
        if not fmt or (a.out.exists() and not a.force):
            raise ValueError("Use a new PNG, JPEG or WebP output path, or pass --force.")
        import requests
        from PIL import Image
        resp = request_image(routes, endpoint, data, a)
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
