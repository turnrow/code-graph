from __future__ import annotations

import json
from typing import TYPE_CHECKING

import requests

from shelf.storage import db
from . import pricing
from .storage.db import connect, Row

if TYPE_CHECKING:
    from shelf.models import Book

LIMIT = 50
_cache = {}


class Catalog:
    def find(self, title: str) -> "Book | None":
        from .search import match
        return match(title)


def load(name):
    import importlib
    importlib.import_module("shelf.plugins")
    return importlib.import_module(name)
