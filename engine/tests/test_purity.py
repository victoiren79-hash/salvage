"""The engine stays pure: no web, ML or numeric-library imports may creep in."""

from __future__ import annotations

import subprocess
import sys

FORBIDDEN = (
    "numpy",
    "pandas",
    "scipy",
    "torch",
    "onnx",
    "onnxruntime",
    "fastapi",
    "flask",
    "starlette",
    "pydantic",
    "uvicorn",
    "requests",
    "httpx",
    "PIL",
    "cv2",
)


def test_engine_imports_nothing_forbidden_in_a_clean_interpreter():
    code = (
        "import salvage_engine, sys; "
        "bad = sorted(set(sys.modules) & set(" + repr(FORBIDDEN) + ")); "
        "print(bad); sys.exit(1 if bad else 0)"
    )
    result = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True)
    assert result.returncode == 0, f"engine imported forbidden modules: {result.stdout.strip()}"


def test_engine_stdlib_only_direct_imports():
    """Every module the engine package imports directly must be stdlib or internal."""
    import importlib.util
    from pathlib import Path

    stdlib = getattr(sys, "stdlib_module_names", set())
    package_root = Path(importlib.util.find_spec("salvage_engine").origin).parent
    local = {p.stem for p in package_root.glob("*.py")} | {"salvage_engine"}
    offenders: list[str] = []
    for source in package_root.glob("*.py"):
        for line in source.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith(("import ", "from ")) and not line.startswith(("from __future__", "from .", "import .")):
                module = line.split()[1].split(".")[0].rstrip(",")
                if module not in stdlib and module not in local:
                    offenders.append(f"{source.name}: {line}")
    assert not offenders, f"non-stdlib imports in engine: {offenders}"
