import { describe, expect, it } from "vitest";
import type * as Pkg from "./index.js";

describe("@zsx/spec skeleton", () => {
  it("exposes type-level contract placeholder", () => {
    const placeholder: keyof typeof import("./index.js") | string = "TODO";
    expect(placeholder).toBe("TODO");
    type _TypeCheck = keyof Pkg.Element | string;
  });
});
