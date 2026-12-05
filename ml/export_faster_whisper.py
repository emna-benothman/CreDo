#!/usr/bin/env python3
"""
Export du modèle Whisper fine-tuné (fusionné) vers CTranslate2 pour faster-whisper (B6 / P8).
"""
from __future__ import annotations

import argparse
import shutil
import subprocess
from pathlib import Path


def main() -> None:
    ap = argparse.ArgumentParser(description="Convertit un checkpoint HuggingFace Whisper en CTranslate2.")
    ap.add_argument("--model-dir", type=Path, required=True, help="Dossier HF fusionné (best_merged)")
    ap.add_argument("--out-dir", type=Path, required=True, help="Dossier CTranslate2 de sortie")
    ap.add_argument("--quantization", choices=["float16", "int8_float16", "int8"], default="int8_float16")
    args = ap.parse_args()

    conv = shutil.which("ct2-transformers-converter")
    if not conv:
        raise SystemExit("ct2-transformers-converter introuvable. Installez ctranslate2>=4.3.1.")

    cmd = [
        conv,
        "--model", str(args.model_dir),
        "--output_dir", str(args.out_dir),
        "--quantization", args.quantization,
        "--copy_files", "tokenizer.json", "preprocessor_config.json",
        "--force",
    ]
    print("Exécution :", " ".join(cmd))
    subprocess.run(cmd, check=True)
    print(f"Export CTranslate2 terminé : {args.out_dir}")


if __name__ == "__main__":
    main()
