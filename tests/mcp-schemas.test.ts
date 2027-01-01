import { describe, expect, it } from "vitest";
import { searchInputSchema } from "@/lib/mcp/schemas";

describe("MCP tool input schemas", () => {
  it("applies search defaults", () => {
    expect(searchInputSchema.parse({ query: "数组" })).toEqual({
      query: "数组",
      locale: "zh",
      limit: 8,
    });
  });

  it.each([
    { query: "" },
    { query: "   " },
    { query: "array", locale: "fr" },
    { query: "q".repeat(201) },
    { query: "array", limit: 0 },
    { query: "array", limit: 21 },
    { query: "array", limit: 1.5 },
  ])("rejects invalid search input %#", (input) => {
    expect(searchInputSchema.safeParse(input).success).toBe(false);
  });
});
