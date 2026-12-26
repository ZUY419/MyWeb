#!/usr/bin/env python3
"""
MyWeb 自訂多標籤模型推論腳本 (搭配 train_tagger.py 產生的 best_model.pt)

用法範例：
  python predict_tagger.py "path/to/image.jpg"
  python predict_tagger.py "path/to/folder" --threshold 0.45 --top-k 8
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import List

import torch
from PIL import Image
from torchvision import transforms

try:
    import timm
except ImportError as exc:
    raise SystemExit("請先安裝 timm：pip install timm") from exc

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def default_model_path() -> Path:
    return Path(__file__).resolve().parents[3] / "Data" / "AI" / "best_model.pt"


def collect_images(target: Path) -> List[Path]:
    if target.is_file():
        return [target]
    if target.is_dir():
        return sorted([p for p in target.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXTS])
    raise SystemExit(f"找不到路徑：{target}")


def main() -> None:
    parser = argparse.ArgumentParser(description="使用 MyWeb 微調模型辨識圖片標籤")
    parser.add_argument("target", type=Path, help="要辨識的圖片或資料夾路徑")
    parser.add_argument("--model-path", type=Path, default=default_model_path(), help="best_model.pt 路徑")
    parser.add_argument("--threshold", type=float, default=0.5, help="顯示標籤的最低信心分數")
    parser.add_argument("--top-k", type=int, default=10, help="最多顯示幾個標籤")
    args = parser.parse_args()

    if not args.model_path.exists():
        raise SystemExit(f"找不到模型權重：{args.model_path}，請先執行 train_tagger.py")

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(args.model_path, map_location=device, weights_only=False)
    classes: List[str] = ckpt["classes"]
    img_size = int(ckpt.get("img_size", 384))
    mean = ckpt.get("mean", (0.485, 0.456, 0.406))
    std = ckpt.get("std", (0.229, 0.224, 0.225))

    model = timm.create_model(ckpt["model_name"], pretrained=False, num_classes=len(classes))
    model.load_state_dict(ckpt["state_dict"])
    model.to(device)
    model.eval()

    tf = transforms.Compose([
        transforms.Resize((img_size, img_size)),
        transforms.ToTensor(),
        transforms.Normalize(mean=mean, std=std),
    ])

    images = collect_images(args.target)
    if not images:
        raise SystemExit("目標資料夾裡沒有支援的圖片。")

    with torch.no_grad():
        for img_path in images:
            with Image.open(img_path) as im:
                x = tf(im.convert("RGB")).unsqueeze(0).to(device)
            probs = torch.sigmoid(model(x)).squeeze(0).cpu().tolist()
            ranked = sorted(zip(classes, probs), key=lambda kv: kv[1], reverse=True)
            picked = [(c, s) for c, s in ranked if s >= args.threshold][: args.top_k]

            print(f"\n=== {img_path.name} ===")
            if not picked:
                top_c, top_s = ranked[0]
                print(f"  （無標籤超過門檻 {args.threshold:.2f}，最高：{top_c} = {top_s:.3f}）")
            else:
                for c, s in picked:
                    print(f"  - {c}: {s:.3f}")


if __name__ == "__main__":
    main()
