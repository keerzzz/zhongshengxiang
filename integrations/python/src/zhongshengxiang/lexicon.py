"""Offline lexicon reader and search over the bundled public fixture or an explicit lexicon path.

Scope boundary:
- By default, loads ONLY the bundled public Golden fixture (``sample-lexicon.json``)
  to strictly respect Plan 5A public/private data isolation.
- Does NOT implement lexicon merging or fall back silently when an explicit path is invalid.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from importlib import resources
from pathlib import Path
from typing import Any

REQUIRED_BUNDLE_FILES = ("elements.json", "specs.json", "recipes.json", "models.json")


@dataclass(frozen=True)
class LexiconBundle:
    elements: tuple[dict[str, Any], ...]
    specs: tuple[dict[str, Any], ...]
    recipes: tuple[dict[str, Any], ...]
    models: tuple[dict[str, Any], ...]
    source: str
    data_coverage: str


def load_public_fixture_bundle() -> LexiconBundle:
    """Load the bundled public Golden fixture (10 elements / 3 specs / 2 recipes / 2 models)."""
    fixture_ref = resources.files("zhongshengxiang").joinpath("fixtures", "sample-lexicon.json")
    if not fixture_ref.is_file():
        raise FileNotFoundError(
            "Bundled public fixture 'sample-lexicon.json' is missing from installed package."
        )
    raw = json.loads(fixture_ref.read_text(encoding="utf-8"))
    return LexiconBundle(
        elements=tuple(raw.get("elements", ())),
        specs=tuple(raw.get("specs", ())),
        recipes=tuple(raw.get("recipes", ())),
        models=tuple(raw.get("models", ())),
        source="bundled:sample-lexicon.json",
        data_coverage="public_fixture",
    )


def load_lexicon_from_path(lexicon_path: str | Path) -> LexiconBundle:
    """Load a lexicon from an explicit bundle JSON file or directory containing the 4 JSON files.

    Raises FileNotFoundError or ValueError explicitly; never falls back silently.
    """
    target = Path(lexicon_path)
    if not target.exists():
        raise FileNotFoundError(f"Explicit lexicon path does not exist: {target}")

    if target.is_file():
        raw = json.loads(target.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("Lexicon bundle JSON must be an object with elements/specs/recipes/models.")
        for key in ("elements", "specs", "recipes", "models"):
            if key not in raw or not isinstance(raw[key], list):
                raise ValueError(f"Lexicon bundle JSON missing required array field: {key}")
        return LexiconBundle(
            elements=tuple(raw["elements"]),
            specs=tuple(raw["specs"]),
            recipes=tuple(raw["recipes"]),
            models=tuple(raw["models"]),
            source=f"file:{target.name}",
            data_coverage="explicit_bundle",
        )

    missing = [name for name in REQUIRED_BUNDLE_FILES if not (target / name).is_file()]
    if missing:
        raise FileNotFoundError(
            f"Explicit lexicon directory is missing required JSON files: {', '.join(missing)}"
        )

    loaded: dict[str, list[dict[str, Any]]] = {}
    for name in REQUIRED_BUNDLE_FILES:
        key = name.removesuffix(".json")
        data = json.loads((target / name).read_text(encoding="utf-8"))
        if not isinstance(data, list):
            raise ValueError(f"{name} must contain a JSON array.")
        loaded[key] = data

    return LexiconBundle(
        elements=tuple(loaded["elements"]),
        specs=tuple(loaded["specs"]),
        recipes=tuple(loaded["recipes"]),
        models=tuple(loaded["models"]),
        source=f"dir:{target.name}",
        data_coverage="explicit_directory",
    )


class LexiconStore:
    """Read-only search and lookup facade over a zsx-lexicon bundle."""

    def __init__(self, bundle: LexiconBundle | None = None, *, lexicon_path: str | Path | None = None) -> None:
        if bundle is not None and lexicon_path is not None:
            raise ValueError("Provide either 'bundle' or 'lexicon_path', not both.")
        if bundle is not None:
            self._bundle = bundle
        elif lexicon_path is not None:
            self._bundle = load_lexicon_from_path(lexicon_path)
        else:
            self._bundle = load_public_fixture_bundle()

        self._elements_by_key: dict[str, dict[str, Any]] = {}
        for el in self._bundle.elements:
            el_id = str(el.get("id", ""))
            if el_id:
                self._elements_by_key[el_id] = el
            for alias in el.get("alias_ids") or ():
                if alias and alias not in self._elements_by_key:
                    self._elements_by_key[str(alias)] = el

        self._recipes_by_key: dict[str, dict[str, Any]] = {}
        for rec in self._bundle.recipes:
            rec_id = str(rec.get("id", ""))
            if rec_id:
                self._recipes_by_key[rec_id] = rec
            for alias in rec.get("alias_ids") or ():
                if alias and alias not in self._recipes_by_key:
                    self._recipes_by_key[str(alias)] = rec

    @property
    def data_coverage(self) -> str:
        return self._bundle.data_coverage

    @property
    def source(self) -> str:
        return self._bundle.source

    def get_element(self, id_or_alias: str) -> dict[str, Any] | None:
        return self._elements_by_key.get(id_or_alias.strip())

    def get_recipe(self, id_or_alias: str) -> dict[str, Any] | None:
        return self._recipes_by_key.get(id_or_alias.strip())

    def list_recipes(self) -> list[dict[str, Any]]:
        return list(self._bundle.recipes)

    def list_models(self, *, include_retired: bool = False) -> list[dict[str, Any]]:
        if include_retired:
            return list(self._bundle.models)
        return [m for m in self._bundle.models if m.get("lifecycle") != "retired"]

    def search_elements(
        self,
        query: str = "",
        *,
        dimension: str | None = None,
        tier: str | None = None,
        model: str | None = None,
        field: str | None = None,
        include_deprecated: bool = False,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        """Offline keyword & dimension search over loaded elements."""
        needle = query.strip().lower()
        results: list[dict[str, Any]] = []
        max_items = max(1, min(limit, 200))

        for el in self._bundle.elements:
            lifecycle = el.get("lifecycle", "active")
            if not include_deprecated and lifecycle in ("deprecated", "retired"):
                continue
            if dimension and el.get("dimension") != dimension:
                continue
            if tier and el.get("tier") != tier:
                continue
            if field and el.get("field") != field:
                continue
            if model:
                support = el.get("support") or {}
                conflicts = el.get("conflict_rules") or {}
                if support.get(model) == "unsupported" or model in conflicts.get("FORBID_MODELS", ()):
                    continue

            if needle:
                name = el.get("name") or {}
                prompt = el.get("prompt") or {}
                haystack = " ".join(
                    [
                        str(el.get("id", "")),
                        " ".join(str(a) for a in (el.get("alias_ids") or ())),
                        str(name.get("zh", "")),
                        str(name.get("en", "")),
                        str(prompt.get("zh", "")),
                        str(prompt.get("en", "")),
                        " ".join(str(p) for p in (el.get("path") or ())),
                    ]
                ).lower()
                if needle not in haystack:
                    continue

            results.append(el)
            if len(results) >= max_items:
                break

        return results


def search_elements(
    query: str = "",
    dimension: str | None = None,
    *,
    lexicon_path: str | Path | None = None,
    tier: str | None = None,
    model: str | None = None,
    field: str | None = None,
    include_deprecated: bool = False,
    limit: int = 20,
) -> list[dict[str, Any]]:
    """Convenience function for offline element search (defaults to bundled public fixture)."""
    store = LexiconStore(lexicon_path=lexicon_path)
    return store.search_elements(
        query,
        dimension=dimension,
        tier=tier,
        model=model,
        field=field,
        include_deprecated=include_deprecated,
        limit=limit,
    )
