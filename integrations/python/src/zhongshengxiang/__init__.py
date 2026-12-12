"""ZhongShengXiang (众生相) Python SDK (v0.2-alpha)."""

from .compiler_bridge import (
    CompilerBridgeError,
    CompilerProviderUnavailableError,
    McpStdioCompilerProvider,
    compile_prompt,
)
from .lexicon import (
    LexiconBundle,
    LexiconStore,
    load_lexicon_from_path,
    load_public_fixture_bundle,
    search_elements,
)
from .schemas import (
    SCHEMA_FILES_BY_KIND,
    SUPPORTED_SCHEMA_KINDS,
    ValidationReport,
    load_schema,
    validate_asset,
    validate_asset_detailed,
)

__version__ = "0.2.0a1"

__all__ = [
    "__version__",
    "CompilerBridgeError",
    "CompilerProviderUnavailableError",
    "LexiconBundle",
    "LexiconStore",
    "McpStdioCompilerProvider",
    "SCHEMA_FILES_BY_KIND",
    "SUPPORTED_SCHEMA_KINDS",
    "ValidationReport",
    "compile_prompt",
    "load_lexicon_from_path",
    "load_public_fixture_bundle",
    "load_schema",
    "search_elements",
    "validate_asset",
    "validate_asset_detailed",
]
