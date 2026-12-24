"""The OpenAPI document the web client is generated from (ADR-002 section 2):
complete, deterministic, and the committed copy up to date."""
import pytest

pytest.importorskip("fastapi")

from backend.api import openapi, problems          # noqa: E402
from backend.api.app import app                    # noqa: E402


def test_every_operation_documents_its_responses():
    spec = app.openapi()
    problem = problems.problem_doc("default")["content"]
    ids = []
    for method, path, op in openapi.operations(spec):
        ids.append(op["operationId"])
        for status, response in op["responses"].items():
            content = response.get("content") or {}
            if status.startswith("2"):
                if status != "204":
                    assert content, (method, path)
                for media in content.values():
                    # itemSchema: of each event of a stream
                    assert media.get("schema") or media.get("itemSchema"), (
                        method, path, "has no response schema")
            else:
                assert content == problem, (method, path, status)
        assert "default" in op["responses"], (method, path)
        assert "security" in op, (method, path)
    assert len(ids) == len(set(ids))
    assert all(i.isidentifier() and i == i.lower() and len(i) <= 32 for i in ids), ids
    schemas = spec["components"]["schemas"]
    assert "HTTPValidationError" not in schemas and "ValidationError" not in schemas
    assert schemas["Problem"]["required"] == ["type", "title", "status", "detail"]
    assert schemas["Problem"]["properties"]["detail"]["type"] == "string"
    assert set(schemas["FieldError"]["properties"]) == {"loc", "msg", "type"}
    used = {name for op in openapi.operations(spec) for need in op[2]["security"] for name in need}
    assert used == set(spec["components"]["securitySchemes"])


def test_the_committed_spec_is_up_to_date():
    assert openapi.main(["--check"]) == 0, "run: python -m backend.api.openapi"


def test_check_fails_on_a_stale_or_missing_file_and_ignores_crlf(tmp_path, capsys):
    path = tmp_path / "openapi.json"
    assert openapi.main(["--check", "--file", str(path)]) == 1             # missing
    assert openapi.main(["--file", str(path)]) == 0
    written = path.read_bytes()
    assert b"\r" not in written and written.endswith(b"}\n")
    assert openapi.main(["--check", "--file", str(path)]) == 0
    path.write_bytes(written.replace(b"\n", b"\r\n"))                      # a Windows checkout
    assert openapi.main(["--check", "--file", str(path)]) == 0
    path.write_bytes(written.replace(b'"start_scan"', b'"begin_scan"'))
    assert openapi.main(["--check", "--file", str(path)]) == 1
    assert "python -m backend.api.openapi" in capsys.readouterr().err


def test_the_output_does_not_depend_on_insertion_order():
    assert openapi.render({"b": 1, "a": {"d": 1, "c": 2}}) == openapi.render(
        {"a": {"c": 2, "d": 1}, "b": 1})
