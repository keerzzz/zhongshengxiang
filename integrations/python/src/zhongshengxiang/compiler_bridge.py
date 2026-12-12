"""Explicit MCP stdio bridge to the canonical @zsx/compiler via zsx-mcp.

Design constraints (G1 minimal route & WP2):
- NEVER defaults to invoking ``npx`` or guessing a monorepo checkout path.
- NEVER falls back to Python string concatenation when no compiler provider is configured.
- NEVER downgrades transport/protocol/provider failures into ``warnings``.
- Preserves ``prompt``, ``negative``, ``params``, ``warnings``, ``blocked``, and routing
  diagnostics returned by ``@zsx/mcp`` verbatim.
"""

from __future__ import annotations

import json
import os
import shlex
import subprocess
import threading
from pathlib import Path
from typing import Any, Mapping, Sequence


class CompilerBridgeError(RuntimeError):
    """Raised when the external @zsx/mcp compiler provider fails or violates protocol."""


class CompilerProviderUnavailableError(CompilerBridgeError):
    """Raised when no explicit MCP compiler provider command is configured or executable."""


def _resolve_provider_command(provider_command: Sequence[str] | str | None) -> list[str]:
    if provider_command is not None:
        if isinstance(provider_command, str):
            cmd = shlex.split(provider_command)
        else:
            cmd = [str(part) for part in provider_command if str(part).strip()]
        if not cmd:
            raise CompilerProviderUnavailableError(
                "Explicit provider_command is empty. Configure e.g. ['node', '/path/to/zsx-mcp/dist/index.js'] or ZSX_MCP_COMMAND."
            )
        return cmd

    env_cmd = os.environ.get("ZSX_MCP_COMMAND", "").strip()
    if env_cmd:
        cmd = shlex.split(env_cmd)
        if cmd:
            return cmd

    raise CompilerProviderUnavailableError(
        "No explicit zsx-mcp compiler provider configured. Pass provider_command=[...] or set "
        "ZSX_MCP_COMMAND (e.g. 'zsx-mcp' or 'node /abs/path/to/integrations/mcp/dist/index.js'). "
        "Offline schema validation (validate_asset) and lexicon search remain available without Node."
    )


def _read_jsonrpc_response(
    stdout: Any,
    expected_id: int,
    timeout_sec: float,
) -> dict[str, Any]:
    result_box: dict[str, Any] = {}
    error_box: list[BaseException] = []

    def _reader() -> None:
        try:
            while True:
                line = stdout.readline()
                if not line:
                    error_box.append(
                        CompilerBridgeError("MCP compiler provider closed stdout before responding.")
                    )
                    return
                stripped = line.strip()
                if not stripped:
                    continue
                msg = json.loads(stripped)
                if isinstance(msg, dict) and msg.get("id") == expected_id:
                    result_box["msg"] = msg
                    return
        except BaseException as exc:  # pragma: no cover - defensive boundary
            error_box.append(exc)

    thread = threading.Thread(target=_reader, daemon=True)
    thread.start()
    thread.join(timeout=timeout_sec)
    if thread.is_alive():
        raise CompilerBridgeError(
            f"Timed out after {timeout_sec:.1f}s waiting for MCP compiler response (id={expected_id})."
        )
    if error_box:
        err = error_box[0]
        if isinstance(err, CompilerBridgeError):
            raise err
        raise CompilerBridgeError(f"Invalid JSON-RPC output from MCP compiler provider: {err}") from err
    return result_box["msg"]


class McpStdioCompilerProvider:
    """Explicit stdio client invoking ``compile_prompt`` on an external ``zsx-mcp`` process."""

    def __init__(
        self,
        provider_command: Sequence[str] | str | None = None,
        *,
        data_dir: str | Path | None = None,
        timeout_sec: float = 15.0,
    ) -> None:
        self._command = _resolve_provider_command(provider_command)
        self._data_dir = str(Path(data_dir)) if data_dir is not None else None
        self._timeout_sec = timeout_sec

    def compile_prompt(self, compile_input: Mapping[str, Any]) -> dict[str, Any]:
        env = os.environ.copy()
        if self._data_dir is not None:
            env["ZSX_DATA_DIR"] = self._data_dir

        try:
            proc = subprocess.Popen(
                self._command,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                env=env,
            )
        except OSError as exc:
            raise CompilerProviderUnavailableError(
                f"Failed to launch MCP compiler provider {self._command[0]!r}: {exc}"
            ) from exc

        assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
        try:
            init_req = {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "zhongshengxiang-python", "version": "0.2.0a1"},
                },
            }
            proc.stdin.write(json.dumps(init_req) + "\n")
            proc.stdin.flush()
            init_resp = _read_jsonrpc_response(proc.stdout, 1, self._timeout_sec)
            if "error" in init_resp:
                raise CompilerBridgeError(f"MCP initialize failed: {init_resp['error']}")

            proc.stdin.write(
                json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n"
            )
            call_req = {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "compile_prompt",
                    "arguments": dict(compile_input),
                },
            }
            proc.stdin.write(json.dumps(call_req) + "\n")
            proc.stdin.flush()

            call_resp = _read_jsonrpc_response(proc.stdout, 2, self._timeout_sec)
            if "error" in call_resp:
                raise CompilerBridgeError(f"MCP tools/call failed: {call_resp['error']}")

            tool_result = call_resp.get("result")
            if not isinstance(tool_result, dict):
                raise CompilerBridgeError("MCP response missing structured 'result' object.")

            content = tool_result.get("content")
            if not isinstance(content, list) or not content:
                raise CompilerBridgeError("MCP compile_prompt returned empty content.")
            first_text = content[0].get("text") if isinstance(content[0], dict) else None
            if not isinstance(first_text, str):
                raise CompilerBridgeError("MCP compile_prompt content[0] missing text payload.")

            payload = json.loads(first_text)
            if tool_result.get("isError"):
                err_msg = payload.get("error", first_text) if isinstance(payload, dict) else first_text
                raise CompilerBridgeError(f"MCP compile_prompt rejected input: {err_msg}")

            if not isinstance(payload, dict) or "prompt" not in payload or "blocked" not in payload:
                raise CompilerBridgeError("MCP compile_prompt payload missing required CompileResult keys.")
            return payload
        finally:
            try:
                proc.stdin.close()
            except OSError:
                pass
            proc.terminate()
            try:
                proc.wait(timeout=3.0)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=3.0)


def compile_prompt(
    compile_input: Mapping[str, Any],
    *,
    provider_command: Sequence[str] | str | None = None,
    data_dir: str | Path | None = None,
    timeout_sec: float = 15.0,
) -> dict[str, Any]:
    """Compile a prompt through an explicitly configured ``zsx-mcp`` stdio provider."""
    provider = McpStdioCompilerProvider(
        provider_command=provider_command,
        data_dir=data_dir,
        timeout_sec=timeout_sec,
    )
    return provider.compile_prompt(compile_input)
