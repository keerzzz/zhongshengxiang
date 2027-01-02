// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { MAX_PROJECT_ARCHIVE_BYTES, type WorkflowImportRecord } from "@zsx/spec";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import { importWorkflowIntoProject } from "../utils/workflow-import.js";
import { WorkflowImportPanel } from "./SemanticWorkflowPanels.js";

const names = ["t2v-precompiled", "flf2v-control-pack", "missing-node-diagnostics"];
const locales = ["zh-CN", "en-US"] as const;
const NativeURL = globalThis.URL;
const blobs: Blob[] = [];
const downloads: string[] = [];
function source(name = "t2v-precompiled") {
  return readFileSync(
    new NativeURL(
      "../../../../integrations/comfyui/workflows/" + name + "-workflow.json",
      import.meta.url,
    ),
    "utf8",
  );
}
function imported(name = "t2v-precompiled") {
  return importWorkflowIntoProject(createDefaultStudioProject(), source(name), {
    fileName: name + ".json",
  });
}
function paste(raw: string) {
  fireEvent.change(screen.getByTestId("workflow-import-text"), { target: { value: raw } });
  fireEvent.click(screen.getByTestId("workflow-import-parse-btn"));
}
async function pick(id: string, raw: string, fileName = "original.json") {
  fireEvent.click(screen.getByTestId("workflow-original-pick-" + id));
  fireEvent.change(screen.getByTestId("workflow-original-file-input"), {
    target: { files: [new File([raw], fileName, { type: "application/json" })] },
  });
  await waitFor(() => expect(screen.getByTestId("workflow-original-review-" + id)).toBeTruthy());
}
function readBlob(blob: Blob, asBytes = false): Promise<string | ArrayBuffer | null> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    if (asBytes) reader.readAsArrayBuffer(blob);
    else reader.readAsText(blob);
  });
}
beforeEach(() => {
  blobs.length = 0;
  downloads.length = 0;
  vi.stubGlobal(
    "URL",
    class extends NativeURL {
      static override createObjectURL(blob: Blob) {
        blobs.push(blob);
        return "blob:workflow-fixture";
      }
      static override revokeObjectURL() {}
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("P4-W workflow panel file round trips", () => {
  it.each(locales)(
    "reopens all three diagnostic files read-only in %s without saving approval or result links",
    (locale) => {
      const onProjectChange = vi.fn();
      render(
        <WorkflowImportPanel
          locale={locale}
          project={createDefaultStudioProject()}
          onProjectChange={onProjectChange}
        />,
      );
      for (const name of names) {
        const record: WorkflowImportRecord = {
          ...imported(name).record,
          executionPolicy: "approved_contract_replay",
          replayApprovedAt: "2027-01-01",
          candidateId: "historical-only",
        };
        paste(JSON.stringify(record));
        const review = screen.getByTestId("workflow-diagnostics-review");
        expect(review.textContent).toContain(locale === "en-US" ? "Read-only" : "只读");
        expect(review.textContent).toContain(record.nodeTypes[0]);
        expect(within(review).queryByRole("checkbox")).toBeNull();
        expect(
          within(review).queryByText(locale === "en-US" ? "Approve replay" : "批准重放"),
        ).toBeNull();
        expect(screen.getByTestId("workflow-import-count").textContent).toBe("0");
        if (name === "missing-node-diagnostics")
          expect(review.textContent).toContain("NotInstalledCustomNode");
      }
      expect(onProjectChange).not.toHaveBeenCalled();
      expect(blobs).toHaveLength(0);
    },
  );

  it.each(locales)(
    "exports and reopens exact source copies of both real workflows in %s",
    async (locale) => {
      for (const name of names.slice(0, 2)) {
        const { project, record } = imported(name);
        const onProjectChange = vi.fn();
        const view = render(
          <WorkflowImportPanel
            locale={locale}
            project={project}
            onProjectChange={onProjectChange}
          />,
        );
        const button = screen.getByTestId(
          "workflow-original-export-" + record.id,
        ) as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        await pick(record.id, source(name), name + ".json");
        expect(button.disabled).toBe(true);
        expect(screen.getByTestId("workflow-original-content-" + record.id).textContent).toBe(
          source(name),
        );
        const checkbox = screen.getByRole("checkbox", {
          name:
            locale === "en-US"
              ? "I reviewed the complete content and have permission to export this copy."
              : "我已核对完整内容，并有权导出此副本。",
        });
        fireEvent.click(checkbox);
        fireEvent.click(button);
        const copy = await readBlob(blobs[blobs.length - 1]!);
        expect(copy).toBe(source(name));
        if (typeof copy !== "string") throw new Error("Expected workflow text.");
        expect(
          importWorkflowIntoProject(createDefaultStudioProject(), copy).record.nodeTypes,
        ).toEqual(record.nodeTypes);
        expect(downloads[downloads.length - 1]).toBe(name + ".workflow-copy.json");
        expect(onProjectChange).not.toHaveBeenCalled();
        view.unmount();
      }
    },
  );

  it("retains the original file bytes including a UTF-8 BOM in an explicitly exported copy", async () => {
    const { project, record } = importWorkflowIntoProject(
      createDefaultStudioProject(),
      "\ufeff" + source(),
    );
    render(
      <WorkflowImportPanel locale="en-US" project={project} onProjectChange={() => undefined} />,
    );
    await pick(record.id, "\ufeff" + source());
    fireEvent.click(screen.getByTestId("workflow-original-reviewed-" + record.id));
    fireEvent.click(screen.getByTestId("workflow-original-export-" + record.id));
    const bytes = await readBlob(blobs[0]!, true);
    if (!(bytes instanceof ArrayBuffer)) throw new Error("Expected original bytes.");
    expect(Array.from(new Uint8Array(bytes))).toEqual(
      Array.from(new TextEncoder().encode("\ufeff" + source())),
    );
  });

  it.each(locales)(
    "clears the reviewed original on a mismatch and gives a recovery action in %s",
    async (locale) => {
      const { project, record } = imported();
      render(
        <WorkflowImportPanel locale={locale} project={project} onProjectChange={() => undefined} />,
      );
      await pick(record.id, source());
      fireEvent.click(screen.getByTestId("workflow-original-reviewed-" + record.id));
      fireEvent.click(screen.getByTestId("workflow-original-pick-" + record.id));
      fireEvent.change(screen.getByTestId("workflow-original-file-input"), {
        target: { files: [new File([source("flf2v-control-pack")], "wrong.json")] },
      });
      await waitFor(() =>
        expect(screen.getByTestId("workflow-import-error").textContent).toContain(
          locale === "en-US" ? "Choose the matching original" : "请选择对应原文件",
        ),
      );
      expect(screen.queryByTestId("workflow-original-review-" + record.id)).toBeNull();
      expect(
        (screen.getByTestId("workflow-original-export-" + record.id) as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(blobs).toHaveLength(0);
    },
  );

  it.each(locales)(
    "keeps legacy records available with a clear reimport path in %s",
    async (locale) => {
      const { project, record } = imported();
      const legacy = {
        ...project,
        workflowImports: [{ ...record, rawSha256: undefined, artifactKind: undefined }],
      };
      const save = vi.fn();
      render(<WorkflowImportPanel locale={locale} project={legacy} onProjectChange={save} />);
      fireEvent.click(screen.getByTestId("workflow-original-pick-" + record.id));
      fireEvent.change(screen.getByTestId("workflow-original-file-input"), {
        target: { files: [new File([source()], "legacy.json")] },
      });
      await waitFor(() =>
        expect(screen.getByTestId("workflow-import-error").textContent).toContain(
          locale === "en-US" ? "Import the original" : "重新导入原文件",
        ),
      );
      expect(screen.getByTestId("workflow-import-count").textContent).toBe("1");
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("shows missing dependencies while keeping explicit copy export separate from replay", async () => {
    const { project, record } = imported("missing-node-diagnostics");
    render(
      <WorkflowImportPanel locale="en-US" project={project} onProjectChange={() => undefined} />,
    );
    expect(
      (screen.getByTestId("workflow-import-approve-" + record.id) as HTMLButtonElement).disabled,
    ).toBe(true);
    await pick(record.id, source("missing-node-diagnostics"));
    expect(screen.getByTestId("workflow-original-review-" + record.id).textContent).toContain(
      "NotInstalledCustomNode",
    );
    fireEvent.click(screen.getByTestId("workflow-original-reviewed-" + record.id));
    fireEvent.click(screen.getByTestId("workflow-original-export-" + record.id));
    expect(await readBlob(blobs[0]!)).toBe(source("missing-node-diagnostics"));
    expect(
      (screen.getByTestId("workflow-import-approve-" + record.id) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("exports diagnostics and reopens the downloaded file without restoring project authority", async () => {
    const { project, record } = imported();
    const save = vi.fn();
    render(<WorkflowImportPanel locale="en-US" project={project} onProjectChange={save} />);
    fireEvent.click(screen.getByTestId("workflow-import-export-" + record.id));
    const report = await readBlob(blobs[0]!);
    if (typeof report !== "string") throw new Error("Expected diagnostics text.");
    expect(JSON.parse(report)).toEqual(record);
    paste(report);
    expect(screen.getByTestId("workflow-diagnostics-review")).toBeTruthy();
    expect(screen.getByTestId("workflow-import-count").textContent).toBe("1");
    expect(save).not.toHaveBeenCalled();
  });

  it("deduplicates raw workflow imports and keeps raw private content out of the saved project", async () => {
    let current = createDefaultStudioProject();
    function Harness() {
      const [project, setProject] = useState(current);
      return (
        <WorkflowImportPanel
          locale="en-US"
          project={project}
          onProjectChange={async (updater) => {
            current = updater(current);
            setProject(current);
            return { durable: true };
          }}
        />
      );
    }
    render(<Harness />);
    const raw = source().replace("smile", "private fixture prompt /home/artist/private");
    paste(raw);
    await waitFor(() => expect(screen.getByTestId("workflow-import-count").textContent).toBe("1"));
    expect(JSON.stringify(current)).not.toContain("private fixture prompt");
    expect(
      screen.queryByTestId("workflow-original-review-" + current.workflowImports![0]!.id),
    ).toBeNull();
    paste(raw);
    await waitFor(() =>
      expect(screen.getByTestId("workflow-import-notice").textContent).toContain(
        "already imported",
      ),
    );
    expect(current.workflowImports).toHaveLength(1);
  });

  it("drops a late original read across project changes and never revives earlier export permission", () => {
    const { project, record } = imported();
    const readers: { result: ArrayBufferLike; onload: (() => void) | null; abort: () => void }[] =
      [];
    vi.stubGlobal(
      "FileReader",
      class {
        result = new TextEncoder().encode(source()).buffer;
        onload: (() => void) | null = null;
        onerror = null;
        readAsArrayBuffer() {
          readers.push(this);
        }
        abort() {}
      },
    );
    const save = vi.fn();
    const view = render(
      <WorkflowImportPanel locale="en-US" project={project} onProjectChange={save} />,
    );
    fireEvent.click(screen.getByTestId("workflow-original-pick-" + record.id));
    fireEvent.change(screen.getByTestId("workflow-original-file-input"), {
      target: { files: [new File([source()], "late.json")] },
    });
    view.rerender(
      <WorkflowImportPanel
        locale="en-US"
        project={{ ...project, id: "different-project" }}
        onProjectChange={save}
      />,
    );
    act(() => readers[0]!.onload?.());
    view.rerender(<WorkflowImportPanel locale="en-US" project={project} onProjectChange={save} />);
    act(() => readers[0]!.onload?.());
    expect(screen.queryByTestId("workflow-original-review-" + record.id)).toBeNull();
    expect(
      (screen.getByTestId("workflow-original-export-" + record.id) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("invalidates a selected original after its record is removed or replaced", async () => {
    const { project, record } = imported();
    const save = vi.fn();
    const view = render(
      <WorkflowImportPanel locale="en-US" project={project} onProjectChange={save} />,
    );
    await pick(record.id, source());
    fireEvent.click(screen.getByTestId("workflow-original-reviewed-" + record.id));
    view.rerender(
      <WorkflowImportPanel
        locale="en-US"
        project={{ ...project, workflowImports: [] }}
        onProjectChange={save}
      />,
    );
    view.rerender(<WorkflowImportPanel locale="en-US" project={project} onProjectChange={save} />);
    expect(screen.queryByTestId("workflow-original-review-" + record.id)).toBeNull();
    expect(
      (screen.getByTestId("workflow-original-export-" + record.id) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("reports unavailable downloads without claiming success", () => {
    const { project, record } = imported();
    vi.stubGlobal("URL", class extends NativeURL {});
    render(
      <WorkflowImportPanel locale="zh-CN" project={project} onProjectChange={() => undefined} />,
    );
    fireEvent.click(screen.getByTestId("workflow-import-export-" + record.id));
    expect(screen.getByTestId("workflow-import-error").textContent).toContain("当前无法下载");
    expect(screen.queryByTestId("workflow-import-notice")).toBeNull();
    expect(blobs).toHaveLength(0);
  });

  it("releases the reviewed original on native dialog close without touching saved workflow records", async () => {
    const { project, record } = imported();
    const save = vi.fn();
    render(
      <dialog open data-testid="native-workflow-dialog">
        <WorkflowImportPanel locale="en-US" project={project} onProjectChange={save} />
      </dialog>,
    );
    await pick(record.id, source());
    fireEvent.click(screen.getByTestId("workflow-original-reviewed-" + record.id));
    fireEvent(screen.getByTestId("native-workflow-dialog"), new Event("close"));
    expect(screen.queryByTestId("workflow-original-review-" + record.id)).toBeNull();
    expect(
      (screen.getByTestId("workflow-original-export-" + record.id) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it.each(locales)(
    "preserves the project and gives a source-tool recovery action for invalid UTF-8 in %s",
    async (locale) => {
      const { project, record } = imported();
      const save = vi.fn();
      render(<WorkflowImportPanel locale={locale} project={project} onProjectChange={save} />);
      fireEvent.click(screen.getByTestId("workflow-original-pick-" + record.id));
      fireEvent.change(screen.getByTestId("workflow-original-file-input"), {
        target: { files: [new File([new Uint8Array([0xff, 0x80])], "invalid.json")] },
      });
      await waitFor(() =>
        expect(screen.getByTestId("workflow-import-error").textContent).toContain(
          locale === "en-US" ? "export a UTF-8 JSON copy" : "另存 UTF-8 JSON 副本",
        ),
      );
      expect(save).not.toHaveBeenCalled();
      expect(
        (screen.getByTestId("workflow-original-export-" + record.id) as HTMLButtonElement).disabled,
      ).toBe(true);
    },
  );

  it("checks the file budget before reading and keeps the previous project", () => {
    const { project } = imported();
    const save = vi.fn();
    render(<WorkflowImportPanel locale="en-US" project={project} onProjectChange={save} />);
    const file = new File([source()], "oversized.json");
    Object.defineProperty(file, "size", { value: MAX_PROJECT_ARCHIVE_BYTES + 1 });
    const read = vi.spyOn(FileReader.prototype, "readAsArrayBuffer");
    fireEvent.change(screen.getByTestId("workflow-import-file-input"), {
      target: { files: [file] },
    });
    expect(screen.getByTestId("workflow-import-error").textContent).toContain("25 MiB");
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByTestId("workflow-import-count").textContent).toBe("1");
  });

  it("does not apply a deferred file import updater to a different project", async () => {
    const initial = createDefaultStudioProject();
    let pending: ((prev: typeof initial) => typeof initial) | undefined;
    let finish: (() => void) | undefined;
    const save = (updater: (prev: typeof initial) => typeof initial) => {
      pending = updater;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    };
    const view = render(
      <WorkflowImportPanel locale="en-US" project={initial} onProjectChange={save} />,
    );
    fireEvent.change(screen.getByTestId("workflow-import-file-input"), {
      target: { files: [new File([source()], "queued.json")] },
    });
    await waitFor(() => expect(pending).toBeDefined());
    const other = { ...initial, id: "another-project" };
    view.rerender(<WorkflowImportPanel locale="en-US" project={other} onProjectChange={save} />);
    expect(() => pending?.(other)).toThrow("Project changed");
    await act(async () => {
      finish?.();
    });
    expect(screen.getByTestId("workflow-import-count").textContent).toBe("0");
    expect(screen.queryByTestId("workflow-import-notice")).toBeNull();
    expect(screen.queryByTestId("workflow-import-error")).toBeNull();
  });

  it.each(locales)("preserves pasted content when saving fails in %s", async (locale) => {
    const project = createDefaultStudioProject();
    render(
      <WorkflowImportPanel
        locale={locale}
        project={project}
        onProjectChange={async () => ({ durable: false })}
      />,
    );
    paste(source());
    await waitFor(() =>
      expect(screen.getByTestId("workflow-import-error").textContent).toContain(
        locale === "en-US" ? "Save failed" : "未能保存",
      ),
    );
    expect((screen.getByTestId("workflow-import-text") as HTMLTextAreaElement).value).toBe(
      source(),
    );
    expect(screen.queryByTestId("workflow-import-notice")).toBeNull();
    expect(project.workflowImports).toBeUndefined();
  });
});
