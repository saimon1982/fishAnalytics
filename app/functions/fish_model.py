"""Pure MiewID inference helpers, independent from Firebase configuration."""

from __future__ import annotations

import hashlib
import logging
import os
import unicodedata
from functools import lru_cache

import numpy as np
import torch
from PIL import Image, ImageOps
from transformers import AutoModel

MODEL_NAME = "conservationxlabs/miewid-msv3"
MODEL_REVISION = os.getenv("MIEWID_MODEL_REVISION", "4f1d7f2")
MODEL_VERSION = f"{MODEL_NAME}@{MODEL_REVISION}"
EMBEDDING_VERSION = "miewid-msv3-feature-hash-1024-v1"
EMBEDDING_DIMENSIONS = 1024


def species_key(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return " ".join(normalized.casefold().split())


@lru_cache(maxsize=1)
def _model() -> AutoModel:
    logging.info("Loading pinned MiewID model %s", MODEL_VERSION)
    model = AutoModel.from_pretrained(
        MODEL_NAME,
        revision=MODEL_REVISION,
        trust_remote_code=True,
    )
    model.eval()
    return model


def _preprocess(path: str) -> torch.Tensor:
    with Image.open(path) as raw:
        image = ImageOps.exif_transpose(raw).convert("RGB")
        image = ImageOps.pad(image, (440, 440), method=Image.Resampling.LANCZOS)
        values = np.asarray(image, dtype=np.float32) / 255.0
    values = (values - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array(
        [0.229, 0.224, 0.225], dtype=np.float32
    )
    return torch.from_numpy(values).permute(2, 0, 1).unsqueeze(0)


def _feature_hash(values: np.ndarray) -> list[float]:
    output = np.zeros(EMBEDDING_DIMENSIONS, dtype=np.float32)
    for index, value in enumerate(values.astype(np.float32, copy=False)):
        digest = hashlib.blake2s(index.to_bytes(4, "little"), digest_size=8).digest()
        bucket = int.from_bytes(digest[:4], "little") % EMBEDDING_DIMENSIONS
        sign = 1.0 if digest[4] & 1 else -1.0
        output[bucket] += sign * value
    norm = float(np.linalg.norm(output))
    if not np.isfinite(norm) or norm == 0:
        raise ValueError("invalid_embedding")
    return (output / norm).tolist()


def embedding(path: str) -> list[float]:
    with torch.inference_mode():
        result = _model()(_preprocess(path))
    if isinstance(result, (tuple, list)):
        result = result[0]
    if hasattr(result, "last_hidden_state"):
        result = result.last_hidden_state
    values = result.detach().cpu().float().numpy().reshape(-1)
    return _feature_hash(values)
