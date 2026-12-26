"""
Twitter (X) 媒體下載工具（骨架檔案）

預計搭配：
- Cookie 路徑：Data/Code Data/x.cookie.txt
- 媒體輸出：Data/Picture Data/
"""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[3]
COOKIE_PATH = BASE_DIR / "Data" / "Code Data" / "x.cookie.txt"
OUTPUT_DIR = BASE_DIR / "Data" / "Picture Data"


def main() -> None:
    print(f"Cookie 路徑: {COOKIE_PATH} (存在: {COOKIE_PATH.exists()})")
    print(f"輸出目錄: {OUTPUT_DIR} (存在: {OUTPUT_DIR.exists()})")


if __name__ == "__main__":
    main()
