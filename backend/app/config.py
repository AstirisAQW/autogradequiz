from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings

BACKEND_ROOT = Path(__file__).resolve().parent.parent


def default_data_dir() -> str:
    return str(BACKEND_ROOT / "data")


class Settings(BaseSettings):
    autograde_data_dir: str = Field(default_factory=default_data_dir)
    autograde_cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    autograde_max_concurrent_scans: int = Field(default=2, ge=1)
    autograde_max_image_pixels: int = Field(default=25_000_000, ge=1_000_000)

    @property
    def cors_origin_list(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.autograde_cors_origins.split(",")
            if origin.strip()
        ]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
