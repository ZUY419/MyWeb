#!/usr/bin/env python3
"""
MyWeb 自訂多標籤深度微調訓練腳本 (PyTorch + timm)

直接讀取 MyWeb 的 Data/Tags/tags.json 與 Data/Picture Data/：
- 自動忽略 "__tags__" 中繼鍵名，保留 "父標籤/子標籤" 複合鍵名
- 自動依 tweet_id 分組切分訓練集 / 驗證集（避免同篇多圖資料洩漏）
- 支援類別數量門檻 (--min-samples)，過濾樣本過少的標籤
- 支援混合精度 (AMP)、類別不平衡權重 (pos_weight)、Cosine 學習率排程
- 自動儲存驗證集 Micro-F1 最佳權重與類別表至 Data/AI/

建議安裝套件：
  pip install torch torchvision timm pillow scikit-learn
"""

from __future__ import annotations

import argparse
import json
import random
import re
from collections import Counter, defaultdict
from pathlib import Path
from typing import Dict, List, Tuple

import torch
import torch.nn as nn
from PIL import Image
from torch.utils.data import DataLoader, Dataset
from torchvision import transforms

try:
    import timm
except ImportError as exc:
    raise SystemExit("請先安裝 timm：pip install timm") from exc

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
TAGS_META_KEY = "__tags__"
TWEET_ID_RE = re.compile(r"(?:^|[^0-9])(\d{15,22})(?:_|[^0-9]|$)")


def detect_default_paths() -> Tuple[Path, Path, Path]:
    """從 Code/Tool/AI/ 往上推算 MyWeb 根目錄。"""
    here = Path(__file__).resolve()
    root = here.parents[3]  # MyWeb/
    tags_file = root / "Data" / "Tags" / "tags.json"
    picture_dir = root / "Data" / "Picture Data"
    out_dir = root / "Data" / "AI"
    return tags_file, picture_dir, out_dir


def extract_group_key(rel_path: str) -> str:
    """以 tweet_id 作為分組鍵，確保同篇貼文的多張圖不會同時出現在訓練集與驗證集。"""
    name = Path(rel_path).name
    m = TWEET_ID_RE.search(name)
    if m:
        return f"tweet:{m.group(1)}"
    return f"file:{rel_path}"


def load_records(
    tags_file: Path,
    picture_dir: Path,
    min_samples: int,
    excluded_file: Path | None = None,
    single_char_only: bool = True,
) -> Tuple[List[Tuple[Path, List[str]]], List[str]]:
    photo_tags_file = tags_file.parent / "photo_tags.json"
    raw: dict = {}
    if photo_tags_file.exists():
        p_raw = json.loads(photo_tags_file.read_text(encoding="utf-8"))
        if isinstance(p_raw, dict):
            raw.update(p_raw)
        if tags_file.exists():
            t_raw = json.loads(tags_file.read_text(encoding="utf-8"))
            if isinstance(t_raw, dict):
                raw[TAGS_META_KEY] = t_raw.get(TAGS_META_KEY, t_raw) if TAGS_META_KEY in t_raw else t_raw
    else:
        if not tags_file.exists():
            raise SystemExit(f"找不到標籤檔案：{tags_file}")
        raw = json.loads(tags_file.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise SystemExit("tags.json 格式錯誤，應為 JSON 物件。")

    excluded_set: set[str] = set()
    if excluded_file and excluded_file.exists():
        try:
            ex_raw = json.loads(excluded_file.read_text(encoding="utf-8"))
            if isinstance(ex_raw, list):
                excluded_set = {str(x).strip() for x in ex_raw if str(x).strip()}
        except Exception:
            pass

    meta = raw.get(TAGS_META_KEY, {}) if isinstance(raw.get(TAGS_META_KEY), dict) else {}

    def is_char_tag(tk: str) -> bool:
        info = meta.get(tk) if isinstance(meta.get(tk), dict) else {}
        t_type = str(info.get("type", "child" if "/" in tk else "parent")).lower()
        parent = str(info.get("parent", tk.split("/", 1)[0] if "/" in tk else ""))
        if t_type == "parent" or tk == "屬性標籤" or parent == "屬性標籤" or tk.startswith("屬性標籤/"):
            return False
        return True

    tag_counts: Counter[str] = Counter()
    valid_items: List[Tuple[Path, str, List[str]]] = []

    for rel_path, tlist in raw.items():
        if rel_path == TAGS_META_KEY or not isinstance(tlist, list):
            continue
        if rel_path in excluded_set:
            continue
        img_path = picture_dir / Path(rel_path.replace("\\", "/"))
        if not img_path.exists() or img_path.suffix.lower() not in IMAGE_EXTS:
            continue
        clean_tags = sorted({str(t).strip() for t in tlist if str(t).strip() and is_char_tag(str(t).strip())})
        if not clean_tags:
            continue
        if single_char_only and len(clean_tags) != 1:
            continue
        valid_items.append((img_path, rel_path, clean_tags))
        for t in clean_tags:
            tag_counts[t] += 1

    classes = sorted([t for t, c in tag_counts.items() if c >= min_samples])
    if not classes:
        raise SystemExit(
            f"沒有任何標籤達到至少 {min_samples} 張圖片的門檻。"
            "請先在 MyWeb 多標記一些圖片，或暫時降低 --min-samples。"
        )
    class_set = set(classes)

    records: List[Tuple[Path, List[str]]] = []
    for img_path, _rel, tags in valid_items:
        filtered = [t for t in tags if t in class_set]
        if filtered:
            records.append((img_path, filtered))

    return records, classes


def grouped_split(
    records: List[Tuple[Path, List[str]]],
    picture_dir: Path,
    val_ratio: float,
    seed: int,
) -> Tuple[List[Tuple[Path, List[str]]], List[Tuple[Path, List[str]]]]:
    groups: Dict[str, List[Tuple[Path, List[str]]]] = defaultdict(list)
    for img_path, tags in records:
        rel = str(img_path.relative_to(picture_dir)).replace("\\", "/")
        groups[extract_group_key(rel)].append((img_path, tags))

    keys = list(groups.keys())
    rng = random.Random(seed)
    rng.shuffle(keys)

    val_target = max(1, int(len(keys) * val_ratio))
    val_keys = set(keys[:val_target])

    train_recs: List[Tuple[Path, List[str]]] = []
    val_recs: List[Tuple[Path, List[str]]] = []
    for k, items in groups.items():
        if k in val_keys:
            val_recs.extend(items)
        else:
            train_recs.extend(items)

    return train_recs, val_recs


class MultiLabelImageDataset(Dataset):
    def __init__(self, records: List[Tuple[Path, List[str]]], class_to_idx: Dict[str, int], transform):
        self.records = records
        self.class_to_idx = class_to_idx
        self.num_classes = len(class_to_idx)
        self.transform = transform

    def __len__(self) -> int:
        return len(self.records)

    def __getitem__(self, idx: int):
        img_path, tags = self.records[idx]
        with Image.open(img_path) as im:
            img = im.convert("RGB")
        x = self.transform(img)
        y = torch.zeros(self.num_classes, dtype=torch.float32)
        for t in tags:
            y[self.class_to_idx[t]] = 1.0
        return x, y


def compute_pos_weight(records: List[Tuple[Path, List[str]]], class_to_idx: Dict[str, int], max_weight: float = 15.0) -> torch.Tensor:
    total = max(1, len(records))
    counts = torch.zeros(len(class_to_idx), dtype=torch.float32)
    for _p, tags in records:
        for t in tags:
            counts[class_to_idx[t]] += 1.0
    neg = total - counts
    weights = neg / torch.clamp(counts, min=1.0)
    return torch.clamp(weights, min=1.0, max=max_weight)


def compute_f1(probs: torch.Tensor, targets: torch.Tensor, threshold: float = 0.5) -> Tuple[float, float]:
    preds = (probs >= threshold).float()
    tp = (preds * targets).sum(dim=0)
    fp = (preds * (1.0 - targets)).sum(dim=0)
    fn = ((1.0 - preds) * targets).sum(dim=0)

    # Micro F1
    micro_tp = tp.sum().item()
    micro_fp = fp.sum().item()
    micro_fn = fn.sum().item()
    micro_f1 = (2 * micro_tp) / max(1e-8, 2 * micro_tp + micro_fp + micro_fn)

    # Macro F1 (僅計算在驗證集中有正樣本的類別)
    present = targets.sum(dim=0) > 0
    per_cls = (2 * tp) / torch.clamp(2 * tp + fp + fn, min=1e-8)
    macro_f1 = per_cls[present].mean().item() if present.any() else 0.0
    return micro_f1, macro_f1


def main() -> None:
    default_tags, default_pic, default_out = detect_default_paths()

    parser = argparse.ArgumentParser(description="MyWeb PyTorch 多標籤微調訓練腳本")
    parser.add_argument("--tags-file", type=Path, default=default_tags, help="Data/Tags/tags.json 路徑")
    parser.add_argument("--picture-dir", type=Path, default=default_pic, help="Data/Picture Data/ 路徑")
    parser.add_argument("--out-dir", type=Path, default=default_out, help="輸出模型資料夾（預設 Data/AI/）")
    parser.add_argument(
        "--model",
        type=str,
        default="convnext_base.fb_in22k_ft_in1k_384",
        help="timm 骨幹模型名稱（也可用 eva02_base_patch14_448.mim_in22k_ft_in22k_in1k 或 swinv2_base_window12to24_192to384.ms_in22k_ft_in1k）",
    )
    parser.add_argument("--img-size", type=int, default=384, help="輸入解析度（需與模型相符）")
    parser.add_argument("--epochs", type=int, default=15, help="訓練輪數")
    parser.add_argument("--batch-size", type=int, default=16, help="批次大小（VRAM 不足請調小為 8 或 4）")
    parser.add_argument("--lr", type=float, default=1e-4, help="學習率")
    parser.add_argument("--weight-decay", type=float, default=1e-2, help="Weight decay")
    parser.add_argument("--min-samples", type=int, default=10, help="每個標籤至少需要幾張圖片才納入訓練")
    parser.add_argument("--val-ratio", type=float, default=0.15, help="驗證集比例")
    parser.add_argument("--threshold", type=float, default=0.5, help="驗證 F1 門檻")
    parser.add_argument("--workers", type=int, default=4, help="DataLoader worker 數量（Windows 若報錯可設 0）")
    parser.add_argument("--seed", type=int, default=42, help="隨機種子")
    args = parser.parse_args()

    torch.manual_seed(args.seed)
    random.seed(args.seed)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"[裝置] {device}")
    print(f"[模型] {args.model} (img_size={args.img_size})")

    records, classes = load_records(args.tags_file, args.picture_dir, args.min_samples, excluded_file=args.out_dir / "excluded.json", single_char_only=True)
    train_recs, val_recs = grouped_split(records, args.picture_dir, args.val_ratio, args.seed)
    class_to_idx = {c: i for i, c in enumerate(classes)}

    print(f"[資料] 總共 {len(records)} 張有效圖片，共 {len(classes)} 個標籤（門檻 >= {args.min_samples} 張）")
    print(f"[切分] 訓練集 {len(train_recs)} 張 / 驗證集 {len(val_recs)} 張（已依 tweet_id 分組）")

    # 讀取模型標準化參數
    model = timm.create_model(args.model, pretrained=True, num_classes=len(classes))
    data_cfg = timm.data.resolve_model_data_config(model)
    mean = data_cfg.get("mean", (0.485, 0.456, 0.406))
    std = data_cfg.get("std", (0.229, 0.224, 0.225))

    train_tf = transforms.Compose([
        transforms.RandomResizedCrop(args.img_size, scale=(0.75, 1.0)),
        transforms.RandomHorizontalFlip(p=0.5),
        transforms.ColorJitter(brightness=0.1, contrast=0.1, saturation=0.1),
        transforms.ToTensor(),
        transforms.Normalize(mean=mean, std=std),
    ])
    val_tf = transforms.Compose([
        transforms.Resize((args.img_size, args.img_size)),
        transforms.ToTensor(),
        transforms.Normalize(mean=mean, std=std),
    ])

    train_loader = DataLoader(
        MultiLabelImageDataset(train_recs, class_to_idx, train_tf),
        batch_size=args.batch_size,
        shuffle=True,
        num_workers=args.workers,
        pin_memory=(device.type == "cuda"),
    )
    val_loader = DataLoader(
        MultiLabelImageDataset(val_recs, class_to_idx, val_tf),
        batch_size=args.batch_size,
        shuffle=False,
        num_workers=args.workers,
        pin_memory=(device.type == "cuda"),
    )

    model.to(device)
    pos_weight = compute_pos_weight(train_recs, class_to_idx).to(device)
    criterion = nn.BCEWithLogitsLoss(pos_weight=pos_weight)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=args.epochs)
    scaler = torch.amp.GradScaler("cuda", enabled=(device.type == "cuda"))

    args.out_dir.mkdir(parents=True, exist_ok=True)
    best_micro = -1.0

    for epoch in range(1, args.epochs + 1):
        model.train()
        running_loss = 0.0
        for x, y in train_loader:
            x, y = x.to(device, non_blocking=True), y.to(device, non_blocking=True)
            optimizer.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", enabled=(device.type == "cuda")):
                logits = model(x)
                loss = criterion(logits, y)
            scaler.scale(loss).backward()
            scaler.step(optimizer)
            scaler.update()
            running_loss += loss.item() * x.size(0)
        scheduler.step()
        train_loss = running_loss / max(1, len(train_recs))

        # 驗證
        model.eval()
        all_probs, all_targets = [], []
        with torch.no_grad():
            for x, y in val_loader:
                x = x.to(device, non_blocking=True)
                with torch.amp.autocast("cuda", enabled=(device.type == "cuda")):
                    logits = model(x)
                    probs = torch.sigmoid(logits)
                all_probs.append(probs.cpu())
                all_targets.append(y)

        probs_t = torch.cat(all_probs, dim=0)
        targets_t = torch.cat(all_targets, dim=0)
        micro_f1, macro_f1 = compute_f1(probs_t, targets_t, threshold=args.threshold)
        print(f"Epoch {epoch:02d}/{args.epochs} | loss={train_loss:.4f} | val_micro_f1={micro_f1:.4f} | val_macro_f1={macro_f1:.4f}")

        if micro_f1 > best_micro:
            best_micro = micro_f1
            ckpt = {
                "model_name": args.model,
                "img_size": args.img_size,
                "mean": mean,
                "std": std,
                "classes": classes,
                "state_dict": model.state_dict(),
                "best_micro_f1": best_micro,
            }
            torch.save(ckpt, args.out_dir / "best_model.pt")
            (args.out_dir / "classes.json").write_text(
                json.dumps({"classes": classes, "model_name": args.model, "img_size": args.img_size}, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            print(f"  -> 已儲存最佳模型 (micro_f1={best_micro:.4f})")

    print(f"[完成] 最佳模型已儲存於：{args.out_dir / 'best_model.pt'}")


if __name__ == "__main__":
    main()
