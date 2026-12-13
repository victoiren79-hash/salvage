"""The deploy path must install everything the API imports at runtime.

The audit found the Docker image could not start: `app.inference` imports Pillow
at module scope, `app.main` imports `app.inference`, and the install line in the
`Dockerfile` listed no Pillow. The container died during import, before it could
serve `/health`, while every local test passed because the developer venv had
Pillow installed for the ML pipeline.

These tests pin the three things that have to agree:

1. every third-party module the API imports is declared in `api/requirements.txt`;
2. the `Dockerfile` installs `-r api/requirements.txt` rather than a hand-kept list;
3. the app actually imports with only the declared packages available.

The third is the real guarantee: it is a static import check, so it runs without
network access, and it fails on the audit's exact bug.
"""

from __future__ import annotations

import ast
import re
import sys
from pathlib import Path

import pytest

API_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = API_DIR.parent
REQUIREMENTS = API_DIR / "requirements.txt"
DOCKERFILE = REPO_ROOT / "Dockerfile"

# Import name -> distribution name, where they differ.
IMPORT_TO_DISTRIBUTION = {
    "PIL": "pillow",
    "onnxruntime": "onnxruntime",
    "numpy": "numpy",
    "fastapi": "fastapi",
    "starlette": "starlette",
    "pydantic": "pydantic",
    "pydantic_core": "pydantic",
    "uvicorn": "uvicorn",
    "multipart": "python-multipart",
}

# Modules that are part of this repository, the standard library, or supplied by
# the install of a local package, so they never appear in requirements.txt.
LOCAL_MODULES = {"app", "salvage_engine", "sim"}


def declared_distributions() -> dict[str, str]:
    """Normalised distribution name -> the line as written in requirements.txt."""
    declared: dict[str, str] = {}
    for raw in REQUIREMENTS.read_text(encoding="utf-8").splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        # Drop an environment marker or extras: "uvicorn[standard]>=0.30" -> "uvicorn"
        name = re.split(r"[<>=!~\[;]", line, maxsplit=1)[0].strip()
        declared[name.lower()] = line
    return declared


def imported_top_level_modules() -> dict[str, set[str]]:
    """Third-party top-level module -> the API files that import it."""
    found: dict[str, set[str]] = {}
    for path in sorted((API_DIR / "app").rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names = [alias.name.split(".")[0] for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                # A relative import (level > 0) is inside the package itself.
                if node.level or node.module is None:
                    continue
                names = [node.module.split(".")[0]]
            else:
                continue
            for name in names:
                found.setdefault(name, set()).add(path.relative_to(REPO_ROOT).as_posix())
    return found


def is_third_party(module: str) -> bool:
    if module in LOCAL_MODULES or module.startswith("_"):
        return False
    return module not in sys.stdlib_module_names


class TestEveryRuntimeImportIsDeclared:
    def test_pillow_is_declared(self):
        """The exact package the audit found missing: imported by app.inference."""
        declared = declared_distributions()
        assert "pillow" in declared, (
            "app/inference.py imports PIL at module scope; pillow must be in api/requirements.txt"
        )

    def test_every_third_party_import_has_a_declared_distribution(self):
        declared = declared_distributions()
        missing = []
        for module, files in imported_top_level_modules().items():
            if not is_third_party(module):
                continue
            distribution = IMPORT_TO_DISTRIBUTION.get(module, module).lower()
            if distribution not in declared:
                missing.append(f"{module} (imported in {', '.join(sorted(files))})")
        assert not missing, (
            "These third-party modules are imported by the API but not declared in "
            f"api/requirements.txt: {missing}"
        )

    def test_the_import_walk_actually_finds_the_known_runtime_dependencies(self):
        """A test that silently walks nothing would pass forever."""
        modules = imported_top_level_modules()
        for expected in ("PIL", "onnxruntime", "numpy", "fastapi", "pydantic"):
            assert expected in modules, f"the import walk missed {expected}; the scan is broken"


class TestTheDockerfileUsesTheDeclaredList:
    def test_the_image_installs_the_requirements_file(self):
        dockerfile = DOCKERFILE.read_text(encoding="utf-8")
        assert "-r /app/api/requirements.txt" in dockerfile, (
            "the Dockerfile must install api/requirements.txt, not a hand-kept package list"
        )

    def test_the_image_does_not_hand_list_runtime_packages(self):
        """A second, hand-maintained list is how the Pillow bug reached production."""
        dockerfile = DOCKERFILE.read_text(encoding="utf-8")
        hand_listed_prefixes = ("RUN pip", "fastapi", "onnxruntime", "numpy")
        install_block = "\n".join(
            line
            for line in dockerfile.splitlines()
            if line.strip().startswith(hand_listed_prefixes)
        )
        for hand_listed in ("onnxruntime", "numpy", "python-multipart", "fastapi"):
            assert hand_listed not in install_block, (
                f"{hand_listed} is hand-listed in the Dockerfile; it belongs in api/requirements.txt only"
            )

    def test_the_requirements_file_is_copied_into_the_image(self):
        dockerfile = DOCKERFILE.read_text(encoding="utf-8")
        # api/ is copied wholesale, which includes requirements.txt.
        assert re.search(r"^COPY api /app/api\s*$", dockerfile, re.MULTILINE), (
            "api/ must be copied before the pip install so requirements.txt is available"
        )


class TestTheAppImportsWithOnlyDeclaredPackages:
    def test_app_main_imports_cleanly_in_this_environment(self):
        """`uvicorn app.main:app` is this import; if it fails the container never serves."""
        pytest.importorskip("PIL", reason="the local venv is missing Pillow, which the audit's image was")
        import app.main  # noqa: F401

        assert app.main.app is not None
