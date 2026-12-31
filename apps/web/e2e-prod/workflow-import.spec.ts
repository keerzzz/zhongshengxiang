import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

test("incomplete ZSX examples retain their read-only diagnostics after download and reload", async ({
  page,
}) => {
  const el = (id: string) => page.getByTestId(id);
  await page.goto("/");
  await el("topbar-import-project-input").setInputFiles({
    name: "project.zsx.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(buildT17UmbrellaProject())),
  });
  await el("studio-open-workflow-import-btn").click();

  const ids: string[] = [];
  for (const [name, field] of [
    ["t2v-precompiled-workflow.json", "specs"],
    ["flf2v-control-pack-workflow.json", "element_ids"],
  ] as const) {
    const raw = readFileSync("../../integrations/comfyui/workflows/" + name, "utf8");
    const graph = JSON.parse(raw);
    if (field === "specs") delete graph.nodes.at(-1).inputs.specs;
    else graph.nodes[1].inputs.element_ids = ["999", 0];
    const buffer = Buffer.from(JSON.stringify(graph));
    const rawSha256 = createHash("sha256").update(buffer).digest("hex");
    const id = "wf-" + rawSha256.slice(0, 10);
    ids.push(id);
    await el("workflow-import-file-input").setInputFiles({
      name,
      mimeType: "application/json",
      buffer,
    });
    await expect(el("workflow-import-compat-" + id)).toHaveText("partial");
    await expect(el("workflow-import-loss-" + id)).toContainText(field);
    await expect(el("workflow-import-approve-" + id)).toBeDisabled();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      el("workflow-import-export-" + id).click(),
    ]);
    expect(JSON.parse(readFileSync(await download.path(), "utf8"))).toMatchObject({
      rawSha256,
      compatibility: "partial",
      executionPolicy: "parse_only",
      lossNotes: expect.arrayContaining([expect.stringContaining(field)]),
    });
  }

  await page.reload();
  await el("studio-open-workflow-import-btn").click();
  await expect(el("workflow-import-count")).toHaveText(String(ids.length));
  for (const id of ids) {
    await expect(el("workflow-import-compat-" + id)).toHaveText("partial");
    await expect(el("workflow-import-policy-" + id)).toHaveText("parse_only");
    await expect(el("workflow-import-approve-" + id)).toBeDisabled();
  }
});
