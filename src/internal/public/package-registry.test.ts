import { describe, expect, test } from "bun:test";
import { Result, Schema } from "effect";
import {
  extractResourceProviderManifest,
  ResourceProviderManifestSchema,
  validateResourceProvider,
} from "jive-abstract-resource-provider";
import * as providerModule from "../../index";
import { packageRegistry } from "./package-registry";

const { id, createdIn, listedIn } = packageRegistry.resourceTypes.package;

describe("a package's id", () => {
  test("is its name as written, in the reach of its scope", () => {
    expect(id.parse("@acme/site")).toEqual({ id: "@acme/site", reach: "@acme", parts: { scope: "@acme", name: "site" } });
    expect(id.parse("site")).toEqual({ id: "site", reach: "unscoped", parts: { scope: "unscoped", name: "site" } });
  });

  test("is refused when npm wouldn't take it, so it can't reach another package's address", () => {
    for (const name of ["@acme/x/../@acme%2fbound", "@acme%2fbound", "@acme/..", "..", "@acme/%2e%2e", "@acme\\bound", "JSONStream", "@Acme/site", "@acme/", "@/site", "acme/site", "", " ", "*", "@acme/*", ".hidden", "_x", "a".repeat(215)]) {
      expect(id.parse(name)).toBeNull();
      expect(createdIn.read({ name, access: "public", publishers: [] })).toBeNull();
    }
  });

  test("is what create gets", () => {
    const parsed = createdIn.read({ name: "@acme/site", access: "public", publishers: [] });
    expect(createdIn.write({ name: "anything", access: "public", publishers: [] }, parsed!)).toEqual({ name: "@acme/site", access: "public", publishers: [] });
  });
});

test("a listing is under a scope, or under none", () => {
  expect(listedIn.read({ scope: "@acme" })).toMatchObject({ reach: "@acme" });
  expect(listedIn.read({ scope: "unscoped" })).toMatchObject({ reach: "unscoped" });
  for (const scope of ["acme", "@acme/..", "@", "*", ""]) expect(listedIn.read({ scope })).toBeNull();
});

test("extractResourceProviderManifest and validateResourceProvider accept packageRegistry", () => {
  const extracted = extractResourceProviderManifest({
    packageName: "jive-resource-provider-package-registry",
    entry: providerModule,
  });
  expect(Result.isSuccess(extracted)).toBe(true);
  if (Result.isFailure(extracted)) return;

  expect(extracted.success.kind).toBe("package-registry");
  expect(extracted.success.exportName).toBe("packageRegistry");
  expect(extracted.success.resourceTypes.map((rt) => rt.name)).toEqual(["organization", "package"]);
  expect(extracted.success.resourceTypes.map((rt) => rt.module)).toEqual(["organizations", "packages"]);
  expect(() =>
    Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(extracted.success),
  ).not.toThrow();

  const validated = validateResourceProvider({
    provider: packageRegistry,
    exportName: "packageRegistry",
    packageName: "jive-resource-provider-package-registry",
  });
  expect(Result.isSuccess(validated)).toBe(true);
});
