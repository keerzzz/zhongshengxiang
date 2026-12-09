import { Button, Input } from "@zsx/ui";
import { AlertCircle, ChevronDown, ChevronRight, ImagePlus, Link2, Trash2, Upload } from "lucide-react";
import {
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { useTranslation } from "react-i18next";

export const ALLOWED_REF_IMAGE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export const MAX_REF_IMAGE_BYTES = 5 * 1024 * 1024;
export const RECOMMENDED_REF_IMAGE_BYTES = 2 * 1024 * 1024;

export type RefImageValidationError =
  | "unsupported_type"
  | "file_too_large"
  | "invalid_uri"
  | "read_failed";

export interface RefImageValidationResult {
  readonly ok: boolean;
  readonly error?: RefImageValidationError | undefined;
  readonly isExternalUrl?: boolean | undefined;
  readonly estimatedBytes?: number | undefined;
}

export function isAllowedRefImageMime(mime: string): boolean {
  return (ALLOWED_REF_IMAGE_MIMES as readonly string[]).includes(mime.toLowerCase());
}

/**
 * Validates a local image File for reference image upload (MIME whitelist + 5 MiB ceiling).
 */
export function validateRefImageFile(file: Pick<File, "type" | "size">): RefImageValidationResult {
  if (!isAllowedRefImageMime(file.type)) {
    return { ok: false, error: "unsupported_type" };
  }
  if (file.size > MAX_REF_IMAGE_BYTES) {
    return { ok: false, error: "file_too_large", estimatedBytes: file.size };
  }
  return { ok: true, isExternalUrl: false, estimatedBytes: file.size };
}

/**
 * Validates a pasted/manual reference image URI (either `data:image/...` Data URL or `http(s)://` URL).
 */
export function validateRefImageUri(raw: string): RefImageValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, isExternalUrl: false };
  }

  if (trimmed.startsWith("data:")) {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(trimmed);
    if (!match) {
      return { ok: false, error: "invalid_uri" };
    }
    const mime = match[1] ?? "";
    const base64Body = (match[2] ?? "").replace(/\s+/g, "");
    if (!isAllowedRefImageMime(mime)) {
      return { ok: false, error: "unsupported_type" };
    }
    const padding = base64Body.endsWith("==") ? 2 : base64Body.endsWith("=") ? 1 : 0;
    const estimatedBytes = Math.max(0, Math.floor((base64Body.length * 3) / 4) - padding);
    if (estimatedBytes > MAX_REF_IMAGE_BYTES) {
      return { ok: false, error: "file_too_large", estimatedBytes };
    }
    return { ok: true, isExternalUrl: false, estimatedBytes };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "invalid_uri" };
    }
    return { ok: true, isExternalUrl: true };
  } catch {
    return { ok: false, error: "invalid_uri" };
  }
}

export function isExternalHttpUrl(uri: string | undefined): boolean {
  if (!uri) {
    return false;
  }
  return /^https?:\/\//i.test(uri.trim());
}

export interface RefImageUploaderProps {
  readonly value: string;
  readonly onChange: (nextUri: string) => void;
  readonly testIdPrefix?: string | undefined;
  readonly disabled?: boolean | undefined;
}

/**
 * Local-first reference image uploader supporting file picker, drag-and-drop, clipboard paste,
 * live thumbnail preview, and collapsible external URL / Data URL fallback.
 * Never clears an existing valid image when a replacement fails validation.
 */
export function RefImageUploader({
  value,
  onChange,
  testIdPrefix = "ref-image",
  disabled = false,
}: RefImageUploaderProps) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [errorCode, setErrorCode] = useState<RefImageValidationError | null>(null);
  const [urlExpanded, setUrlExpanded] = useState(() => isExternalHttpUrl(value));
  const [urlDraft, setUrlDraft] = useState(() => (isExternalHttpUrl(value) ? value : ""));
  const [sizeNotice, setSizeNotice] = useState<string | null>(null);

  const errorMessage = errorCode
    ? errorCode === "unsupported_type"
      ? t("refUploadErrType")
      : errorCode === "file_too_large"
        ? t("refUploadErrSize")
        : errorCode === "read_failed"
          ? t("refUploadErrRead")
          : t("refUploadErrUri")
    : null;

  const processFile = (file: File | undefined) => {
    if (!file || disabled) {
      return;
    }
    const check = validateRefImageFile(file);
    if (!check.ok) {
      setErrorCode(check.error ?? "unsupported_type");
      return;
    }
    if (typeof FileReader === "undefined") {
      setErrorCode("read_failed");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setErrorCode(null);
        setSizeNotice(
          file.size > RECOMMENDED_REF_IMAGE_BYTES ? t("refUploadLargeHint") : null,
        );
        onChange(reader.result);
      } else {
        setErrorCode("read_failed");
      }
    };
    reader.onerror = () => {
      setErrorCode("read_failed");
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    processFile(file);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) {
      return;
    }
    const file = event.dataTransfer.files?.[0];
    processFile(file);
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (disabled) {
      return;
    }
    const items = event.clipboardData?.items;
    if (!items) {
      return;
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item && item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          processFile(file);
          return;
        }
      }
    }
  };

  const handleApplyUrl = () => {
    const trimmed = urlDraft.trim();
    if (!trimmed) {
      setErrorCode(null);
      setSizeNotice(null);
      onChange("");
      return;
    }
    const check = validateRefImageUri(trimmed);
    if (!check.ok) {
      setErrorCode(check.error ?? "invalid_uri");
      return;
    }
    setErrorCode(null);
    setSizeNotice(
      !check.isExternalUrl &&
        check.estimatedBytes !== undefined &&
        check.estimatedBytes > RECOMMENDED_REF_IMAGE_BYTES
        ? t("refUploadLargeHint")
        : null,
    );
    onChange(trimmed);
  };

  const hasImage = value.trim().length > 0;
  const externalPreview = isExternalHttpUrl(value);

  return (
    <div
      data-testid={`${testIdPrefix}-uploader`}
      onPaste={handlePaste}
      className="flex flex-col gap-2"
    >
      <input
        ref={fileInputRef}
        type="file"
        data-testid={`${testIdPrefix}-file-input`}
        accept={ALLOWED_REF_IMAGE_MIMES.join(",")}
        disabled={disabled}
        onChange={handleFileChange}
        className="hidden"
      />

      {hasImage ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`flex items-center gap-3 rounded-lg border p-2.5 transition-colors ${
            dragging
              ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
              : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)]"
          }`}
        >
          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]">
            <img
              src={value}
              alt={t("refUploadPreviewAlt")}
              data-testid={`${testIdPrefix}-preview-img`}
              className="h-full w-full object-cover"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate text-xs font-medium text-[var(--zsx-text-primary)]">
              {externalPreview ? t("refUploadSourceExternal") : t("refUploadSourceLocal")}
            </span>
            <span className="text-[11px] text-[var(--zsx-text-muted)]">
              {externalPreview ? t("refUploadExternalNotice") : t("refUploadLocalNotice")}
            </span>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={disabled}
                data-testid={`${testIdPrefix}-replace-btn`}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3 w-3" aria-hidden="true" />
                <span>{t("refUploadReplaceBtn")}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={disabled}
                data-testid={`${testIdPrefix}-remove-btn`}
                onClick={() => {
                  setErrorCode(null);
                  setSizeNotice(null);
                  setUrlDraft("");
                  onChange("");
                }}
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>{t("refUploadRemoveBtn")}</span>
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div
          tabIndex={0}
          role="group"
          aria-label={t("refUploadDropLabel")}
          data-testid={`${testIdPrefix}-dropzone`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-3 py-4 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)] ${
            dragging
              ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
              : "border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-panel)] hover:border-[var(--zsx-accent)]"
          }`}
        >
          <ImagePlus className="h-5 w-5 text-[var(--zsx-text-muted)]" aria-hidden="true" />
          <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              disabled={disabled}
              data-testid={`${testIdPrefix}-pick-btn`}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3 w-3" aria-hidden="true" />
              <span>{t("refUploadPickBtn")}</span>
            </Button>
            <span className="text-[var(--zsx-text-secondary)]">{t("refUploadDropOrPaste")}</span>
          </div>
          <p className="text-[11px] text-[var(--zsx-text-muted)]">{t("refUploadFormatHint")}</p>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          data-testid={`${testIdPrefix}-error`}
          className="flex items-start gap-1.5 rounded-md border border-[var(--zsx-danger)] bg-[var(--zsx-danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--zsx-danger)]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {sizeNotice && !errorMessage && (
        <p className="text-[11px] text-[var(--zsx-warning)]">{sizeNotice}</p>
      )}

      {/* Collapsible secondary URL / Data URL fallback */}
      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          data-testid={`${testIdPrefix}-url-toggle`}
          aria-expanded={urlExpanded}
          onClick={() => setUrlExpanded((prev) => !prev)}
          className="inline-flex w-fit items-center gap-1 text-[11px] text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]"
        >
          {urlExpanded ? (
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
          )}
          <Link2 className="h-3 w-3" aria-hidden="true" />
          <span>{t("refUploadUrlFallbackToggle")}</span>
        </button>

        {urlExpanded && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5">
              <Input
                data-testid={`${testIdPrefix}-uri-input`}
                value={urlDraft}
                disabled={disabled}
                onChange={(e) => setUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleApplyUrl();
                  }
                }}
                placeholder={t("projectBibleRefUriPlaceholder")}
                className="h-7 flex-1 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={disabled}
                data-testid={`${testIdPrefix}-uri-apply-btn`}
                onClick={handleApplyUrl}
              >
                {t("refUploadApplyUrlBtn")}
              </Button>
            </div>
            <p className="text-[10px] text-[var(--zsx-text-muted)]">
              {t("refUploadExternalNotice")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
