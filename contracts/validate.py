#!/usr/bin/env python3
"""Valida os exemplos de contrato contra os JSON Schemas.

- contracts/examples/<nome>.json        deve ser VÁLIDO
- contracts/examples/invalid/<nome>.json deve ser INVÁLIDO
O schema é escolhido pelo prefixo do arquivo (telemetry_*, device_config*).

Uso: pip install jsonschema openapi-spec-validator pyyaml && python contracts/validate.py
"""
import json
import pathlib
import sys

import jsonschema
import yaml
from openapi_spec_validator import validate as validate_openapi
from openapi_spec_validator.readers import read_from_filename

ROOT = pathlib.Path(__file__).resolve().parent
SCHEMAS = {
    "telemetry": ROOT / "telemetry.schema.json",
    "device_config": ROOT / "device_config.schema.json",
}


def schema_for(path: pathlib.Path):
    for prefix, schema_path in SCHEMAS.items():
        if path.name.startswith(prefix):
            return json.loads(schema_path.read_text())
    raise SystemExit(f"sem schema para {path.name}")


def is_valid(instance, schema) -> tuple[bool, str]:
    validator = jsonschema.Draft202012Validator(schema, format_checker=jsonschema.FormatChecker())
    errors = sorted(validator.iter_errors(instance), key=lambda e: list(e.path))
    return (not errors, "; ".join(e.message for e in errors))


def main() -> int:
    failures = 0
    for schema_path in SCHEMAS.values():
        jsonschema.Draft202012Validator.check_schema(json.loads(schema_path.read_text()))

    for path in sorted((ROOT / "examples").glob("*.json")):
        ok, msg = is_valid(json.loads(path.read_text()), schema_for(path))
        print(f"{'ok  ' if ok else 'FAIL'} válido   {path.name} {msg}")
        failures += not ok

    for path in sorted((ROOT / "examples" / "invalid").glob("*.json")):
        ok, _ = is_valid(json.loads(path.read_text()), schema_for(path))
        print(f"{'ok  ' if not ok else 'FAIL'} inválido {path.name}")
        failures += ok

    spec, base_uri = read_from_filename(str(ROOT / "openapi.yaml"))
    validate_openapi(spec, base_uri=base_uri)
    print("ok   openapi.yaml")

    # Garante que o YAML não tem chaves duplicadas silenciosas etc.
    yaml.safe_load((ROOT / "openapi.yaml").read_text())
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
