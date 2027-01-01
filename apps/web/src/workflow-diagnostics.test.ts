import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDefaultStudioProject } from "./store/local-project-store.js";
import {
  approveWorkflowReplay,
  diagnoseWorkflowImport,
  importWorkflowIntoProject,
} from "./utils/workflow-import.js";

function example(name = "t2v-precompiled"): {
  id: string;
  version: string;
  nodes: { id: string | number; type: string; inputs: Record<string, unknown> }[];
} {
  const path = new URL(
    `../../../integrations/comfyui/workflows/${name}-workflow.json`,
    import.meta.url,
  );
  return JSON.parse(readFileSync(path, "utf8"));
}

function diagnose(graph: unknown) {
  return diagnoseWorkflowImport(JSON.stringify(graph));
}

describe("ZSX 0.2.0-alpha example workflow diagnostics", () => {
  it.each(["t2v-precompiled", "flf2v-control-pack"])("checks each required input in %s", (name) => {
    const graph = example(name);
    expect(diagnose(graph).compatibility).toBe("compatible");
    const required = new Map([
      ["ZSXElementSelector", ["dimension", "keyword"]],
      ["ZSXRecipeLoader", ["recipe_id", "element_ids"]],
      ["ZSXPromptCompiler", ["canonical", "target_model", "specs"]],
      ["ZSXControlPackLoader", ["pack_path"]],
    ]);
    for (const node of graph.nodes) {
      for (const key of required.get(node.type)!) {
        const value = node.inputs[key];
        delete node.inputs[key];
        const result = diagnose(graph);
        expect(result.compatibility).toBe("partial");
        expect(result.lossNotes[0]).toBe(
          `Node ${node.id} (${node.type}) is missing required input ${key}.`,
        );
        node.inputs[key] = value;
      }
    }
  });

  it("resolves explicit mixed IDs in any order and allows empty strings and omitted options", () => {
    const graph = example();
    const [selector, recipe, compiler] = graph.nodes;
    selector!.id = "0";
    selector!.inputs = { dimension: "ALL", keyword: "" };
    recipe!.id = " loader ";
    recipe!.inputs = { recipe_id: "", element_ids: [0, 0] };
    compiler!.inputs = { canonical: [" loader ", 0], target_model: "kling", specs: "{}" };
    graph.nodes.reverse();
    expect(diagnose(graph).compatibility).toBe("compatible");
    compiler!.inputs.canonical = ["loader", 0];
    expect(diagnose(graph).compatibility).toBe("partial");
  });

  it("identifies dangling, miswired and malformed links on both input ports", () => {
    const graph = example();
    for (const link of [[99, 0], [1, 0], [2, 1], [2, false], [2, "0"], [2], [2, 0, 0], "2"]) {
      graph.nodes[1]!.inputs.element_ids = ["missing", 0];
      graph.nodes[2]!.inputs.canonical = link;
      const result = diagnose(graph);
      expect(result.compatibility).toBe("partial");
      expect(result.lossNotes.slice(0, 2)).toEqual([
        "Node 2 (ZSXRecipeLoader) input element_ids must reference ZSXElementSelector output 0.",
        "Node 3 (ZSXPromptCompiler) input canonical must reference ZSXRecipeLoader output 0.",
      ]);
    }
  });

  it("only resolves a unique explicit string or safe integer ID", () => {
    const graph = example();
    const selector = graph.nodes[0]!;
    const blankIds = [
      "",
      " ",
      "\u001c",
      "\u001d",
      "\u001e",
      "\u001f",
      "\u0085",
      "\ufeff",
      "\u0085 \ufeff",
    ];
    for (const id of [undefined, true, ...blankIds, 1e-7, Number.MAX_SAFE_INTEGER + 1]) {
      graph.nodes[1]!.inputs.element_ids = [id ?? 1, 0];
      const nodes = [{ ...selector, id }, ...graph.nodes.slice(1)];
      expect(diagnose({ ...graph, nodes }).compatibility).toBe("partial");
    }
    graph.nodes.push({ ...selector, id: "1" });
    graph.nodes[1]!.inputs.element_ids = [1, 0];
    expect(diagnose(graph).compatibility).toBe("partial");
  });

  it("reports the original array index when a node has no ID", () => {
    const graph = example();
    const compiler = { ...graph.nodes[2]!, id: undefined };
    delete compiler.inputs.specs;
    const nodes = [null, ...graph.nodes.slice(0, 2), compiler];
    expect(diagnose({ ...graph, nodes }).lossNotes).toContain(
      "Node at index 3 (ZSXPromptCompiler) is missing required input specs.",
    );
  });

  it("preserves other versions, IDs and editor representations", () => {
    const graph = example();
    graph.nodes[2]!.inputs.specs = null;
    expect(diagnose(graph).compatibility).toBe("partial");
    for (const extra of [{ version: "0.3.40" }, { id: "other" }, { links: [] }, { edges: [] }]) {
      expect(diagnose({ ...graph, ...extra }).compatibility).toBe("compatible");
    }
    Object.assign(graph.nodes[2]!, { inputs: [], widgets_values: [] });
    expect(diagnose(graph).compatibility).toBe("compatible");
  });

  it("keeps incompatible precedence, explicit approval and historical hash deduplication", () => {
    const graph = example();
    delete graph.nodes[2]!.inputs.specs;
    const raw = JSON.stringify(graph);
    const first = importWorkflowIntoProject(createDefaultStudioProject(), raw);
    expect(first.record).toMatchObject({ compatibility: "partial", executionPolicy: "parse_only" });
    const approved = approveWorkflowReplay(first.project, first.record.id);
    expect(approved.project.workflowImports?.[0]?.executionPolicy).toBe("approved_contract_replay");
    const previous = { ...first.record, compatibility: "compatible" as const, lossNotes: [] };
    const project = { ...first.project, workflowImports: [previous] };
    expect(importWorkflowIntoProject(project, raw).record).toBe(previous);
    expect(diagnoseWorkflowImport(raw, { availableNodeTypes: [] }).compatibility).toBe(
      "incompatible",
    );
    graph.nodes.push({ id: 4, type: "PythonScript", inputs: {} });
    const unsafe = diagnoseWorkflowImport(JSON.stringify(graph), {
      availableNodeTypes: graph.nodes.map((node) => node.type),
    });
    expect(unsafe.compatibility).toBe("incompatible");
    expect(unsafe.lossNotes[0]).toContain("specs");
  });
});
