import { describe, expect, test } from "bun:test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { Array as Arr, Option, Record, Result, Schema } from "effect";
import {
  extractResourceProviderManifest,
  ResourceProviderManifestSchema,
  serializeSetup,
  serializeValidator,
  setupArgValidators,
  validateResourceProvider,
  type ResourceRefOf,
} from "jive-abstract-resource-provider";
import * as providerModule from "../../index";
import { packageRegistry, type PackageRegistryComponentApi } from "./package-registry";

const { organization, package: pkg } = packageRegistry.resourceTypes;

type AssertEqual<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertType = <_Assertion extends true>(): void => {};

describe("an organization's id", () => {
  test("is its scope name without '@', with reach prefixed by '@'", () => {
    const parsed = { id: "acme", reach: "@acme", parts: { name: "acme" } };
    expect(organization.id.parseId("acme")).toEqual(Option.some(parsed));
    expect(organization.id.fromParts({ name: "acme" })).toEqual(Option.some(parsed));
    expect(organization.listedIn).toBe("everything");
    expect(organization.idAfterChanges(parsed, {})).toBe("unchanged");

    const maybeWritten = Option.map(organization.createdIn.readId({ name: "acme" }), (read) => organization.createdIn.write({ name: "other" }, read));
    expect(maybeWritten).toEqual(Option.some({ name: "acme" }));
  });

  test("declares no cross-resource setup contract", () => {
    expect(organization.setup).toEqual(Option.none());
  });
});

describe("a package's id", () => {
  test("is its name as written, in the reach of its scope", () => {
    expect(pkg.id.parseId("@acme/site")).toEqual(Option.some({ id: "@acme/site", reach: "@acme", parts: { scope: "@acme", name: "site" } }));
    expect(pkg.id.parseId("site")).toEqual(Option.some({ id: "site", reach: "unscoped", parts: { scope: "unscoped", name: "site" } }));
    expect(pkg.id.fromParts({ scope: "@acme", name: "site" })).toEqual(
      Option.some({ id: "@acme/site", reach: "@acme", parts: { scope: "@acme", name: "site" } }),
    );
    expect(pkg.id.fromParts({ scope: "unscoped", name: "site" })).toEqual(
      Option.some({ id: "site", reach: "unscoped", parts: { scope: "unscoped", name: "site" } }),
    );
  });

  test("is refused when the registry wouldn't take it, so it can't reach another package's address", () => {
    for (const name of [
      "@acme/x/../@acme%2fbound",
      "@acme%2fbound",
      "@acme/..",
      "..",
      "@acme/%2e%2e",
      "@acme\\bound",
      "JSONStream",
      "@Acme/site",
      "@acme/",
      "@/site",
      "acme/site",
      "",
      " ",
      "*",
      "@acme/*",
      ".hidden",
      "_x",
      "a".repeat(215),
    ]) {
      expect(pkg.id.parseId(name)).toEqual(Option.none());
      expect(pkg.createdIn.readId({ name, access: "public", publishers: [] })).toEqual(Option.none());
    }
  });

  test("is what create gets and remains unchanged after updates", () => {
    const maybeParsed = pkg.createdIn.readId({ name: "@acme/site", access: "public", publishers: [] });
    expect(Option.isSome(maybeParsed)).toBe(true);
    if (Option.isNone(maybeParsed)) return;

    expect(pkg.createdIn.write({ name: "anything", access: "public", publishers: [] }, maybeParsed.value)).toEqual({
      name: "@acme/site",
      access: "public",
      publishers: [],
    });
    expect(pkg.idAfterChanges(maybeParsed.value, { access: "restricted" })).toBe("unchanged");
  });
});

test("a listing is under a scope, or under none", () => {
  expect(pkg.listedIn).not.toBe("everything");
  if (pkg.listedIn === "everything") return;

  expect(pkg.listedIn.readId({ scope: "@acme" })).toEqual(Option.some({ id: "@acme", reach: "@acme", parts: { scope: "@acme" } }));
  expect(pkg.listedIn.readId({ scope: "unscoped" })).toEqual(Option.some({ id: "unscoped", reach: "unscoped", parts: { scope: "unscoped" } }));
  for (const scope of ["acme", "@acme/..", "@", "*", ""]) {
    expect(pkg.listedIn.readId({ scope })).toEqual(Option.none());
  }
});

describe("package setup contract", () => {
  test("declares cross-resource git-host.repository wiring and generic optional setup args", () => {
    expect(Option.isSome(pkg.setup)).toBe(true);
    if (Option.isNone(pkg.setup)) return;

    const setup = pkg.setup.value;
    expect(setup.authorizeOn).toBe("resource");
    expect(setup.requires).toBe("administer");
    expect(setup.resourceArguments).toEqual([{ argument: "repository", provider: "git-host", resourceType: "repository", optional: false }]);
    expect(Object.keys(setup.args)).toEqual(["access", "workflowFile", "environment"]);

    const argValidators = setupArgValidators(setup);
    expect(Object.keys(argValidators).sort()).toEqual(["access", "environment", "repository", "workflowFile"]);
    const maybeRepoValidator = Record.get(argValidators, "repository");
    expect(Option.isSome(maybeRepoValidator)).toBe(true);
    if (Option.isNone(maybeRepoValidator)) return;
    expect(serializeValidator(maybeRepoValidator.value, "setup.repository")).toEqual(
      Result.succeed({
        type: "object",
        value: {
          provider: { fieldType: { type: "literal", value: "git-host" }, optional: false },
          resourceType: { fieldType: { type: "literal", value: "repository" }, optional: false },
          id: { fieldType: { type: "string" }, optional: false },
          system: { fieldType: { type: "string" }, optional: true },
          parts: {
            fieldType: {
              type: "record",
              keys: { type: "string" },
              values: { fieldType: { type: "string" }, optional: false },
            },
            optional: true,
          },
          immutableId: { fieldType: { type: "string" }, optional: true },
        },
      }),
    );

    const serialized = serializeSetup(setup);
    expect(Result.isSuccess(serialized)).toBe(true);
    if (Result.isFailure(serialized)) return;
    expect(serialized.success.requires).toBe("administer");
    expect(serialized.success.authorizeAt).toEqual(Option.none());
    expect(serialized.success.resourceArguments).toEqual([{ argument: "repository", provider: "git-host", resourceType: "repository", optional: false }]);
  });

  test("types PackageRegistryComponentApi with setup on packages only", () => {
    type Api = PackageRegistryComponentApi;
    assertType<AssertEqual<keyof Api, "connection" | "organizations" | "packages">>();
    assertType<AssertEqual<keyof Api["organizations"], "create" | "get" | "list" | "update" | "remove">>();
    assertType<AssertEqual<keyof Api["packages"], "create" | "get" | "list" | "update" | "remove" | "setup">>();

    type SetupFnArgs = FunctionArgs<Api["packages"]["setup"]>;
    assertType<AssertEqual<SetupFnArgs["id"], string>>();
    assertType<AssertEqual<SetupFnArgs["repository"], ResourceRefOf<"git-host", "repository">>>();
    assertType<AssertEqual<Required<SetupFnArgs["repository"]>["immutableId"], string>>();
    assertType<AssertEqual<{ provider: "git-host"; resourceType: "repository"; id: string } extends SetupFnArgs["repository"] ? true : false, true>>();
    assertType<
      AssertEqual<{ provider: "git-host"; resourceType: "repository"; id: string; immutableId: string } extends SetupFnArgs["repository"] ? true : false, true>
    >();
    assertType<AssertEqual<Required<SetupFnArgs>["access"], "public" | "restricted">>();
    assertType<AssertEqual<Required<SetupFnArgs>["workflowFile"], string>>();
    assertType<AssertEqual<Required<SetupFnArgs>["environment"], string>>();

    type SetupFnReturn = FunctionReturnType<Api["packages"]["setup"]>;
    assertType<AssertEqual<SetupFnReturn["status"], "ready" | "inProgress" | "personNeeded" | "passkeyApproval" | "refused">>();
    assertType<AssertEqual<Extract<SetupFnReturn, { status: "ready" }>["resource"]["access"], "public" | "restricted">>();
    expect(true).toBe(true);
  });
});

test("extractResourceProviderManifest and validateResourceProvider serialize package.setup into jive.resourceProvider", () => {
  const extracted = extractResourceProviderManifest({
    packageName: "jive-resource-provider-package-registry",
    maybeConfiguredKind: Option.none(),
    entry: providerModule,
  });
  expect(Result.isSuccess(extracted)).toBe(true);
  if (Result.isFailure(extracted)) return;

  const manifest = extracted.success;
  expect(manifest.kind).toBe("package-registry");
  expect(manifest.exportName).toBe("packageRegistry");
  expect(manifest.resourceTypes.map((rt) => rt.name)).toEqual(["organization", "package"]);
  expect(manifest.resourceTypes.map((rt) => rt.module)).toEqual(["organizations", "packages"]);

  const maybeOrgType = Option.fromUndefinedOr(manifest.resourceTypes.find((rt) => rt.name === "organization"));
  const maybePkgType = Option.fromUndefinedOr(manifest.resourceTypes.find((rt) => rt.name === "package"));
  expect(Option.isSome(maybeOrgType)).toBe(true);
  expect(Option.isSome(maybePkgType)).toBe(true);
  if (Option.isNone(maybeOrgType) || Option.isNone(maybePkgType)) return;

  expect(maybeOrgType.value.setup).toEqual(Option.none());
  expect(Option.isSome(maybePkgType.value.setup)).toBe(true);
  if (Option.isNone(maybePkgType.value.setup)) return;

  const serializedSetup = maybePkgType.value.setup.value;
  expect(serializedSetup.requires).toBe("administer");
  expect(serializedSetup.authorizeAt).toEqual(Option.none());
  expect(serializedSetup.resourceArguments).toEqual([{ argument: "repository", provider: "git-host", resourceType: "repository", optional: false }]);
  expect(serializedSetup.args).toEqual({
    access: {
      fieldType: {
        type: "union",
        value: [
          { type: "literal", value: "public" },
          { type: "literal", value: "restricted" },
        ],
      },
      optional: true,
    },
    workflowFile: { fieldType: { type: "string" }, optional: true },
    environment: { fieldType: { type: "string" }, optional: true },
  });

  const encoded = Schema.encodeSync(ResourceProviderManifestSchema)(manifest);
  const maybeEncodedOrg = Arr.get(encoded.resourceTypes, 0);
  const maybeEncodedPkg = Arr.get(encoded.resourceTypes, 1);
  expect(Option.isSome(maybeEncodedOrg)).toBe(true);
  expect(Option.isSome(maybeEncodedPkg)).toBe(true);
  if (Option.isNone(maybeEncodedOrg) || Option.isNone(maybeEncodedPkg)) return;

  expect("setup" in maybeEncodedOrg.value).toBe(false);
  expect("setup" in maybeEncodedPkg.value).toBe(true);

  const decoded = Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(encoded);
  expect(decoded).toEqual(manifest);

  const validated = validateResourceProvider({
    provider: packageRegistry,
    exportName: "packageRegistry",
    packageName: "jive-resource-provider-package-registry",
    maybeConfiguredKind: Option.none(),
  });
  expect(Result.isSuccess(validated)).toBe(true);
});

describe("what a grant on an organization or a package is checked against", () => {
  const acme = { id: "acme", reach: "@acme", parts: { name: "acme" } };

  test("a name no organization can have is refused, in an id and in a spec", () => {
    for (const name of ["@acme", "Acme", "acme/site", "", " ", "*", "..", ".hidden", "_x", "ac%6de", "a".repeat(215)]) {
      expect(organization.id.parseId(name)).toEqual(Option.none());
      expect(organization.id.fromParts({ name })).toEqual(Option.none());
      expect(organization.createdIn.readId({ name })).toEqual(Option.none());
    }
  });

  test("the reach of a package without a scope is no scope to write one under", () => {
    for (const name of ["unscoped/site", "@acme/site/x"]) expect(pkg.id.parseId(name)).toEqual(Option.none());
  });

  test("a scope or a name that no package can have is refused in the parts of an id", () => {
    for (const parts of [
      { scope: "acme", name: "site" },
      { scope: "@", name: "site" },
      { scope: "", name: "site" },
      { scope: "@acme/x", name: "site" },
      { scope: "@acme", name: "a/b" },
      { scope: "@acme", name: "" },
      { scope: "unscoped", name: "@acme" },
    ]) {
      expect(pkg.id.fromParts(parts)).toEqual(Option.none());
    }
  });

  test("each is created at an id of its own format, and packages are listed under the scope that was checked", () => {
    expect(organization.createdIn.id).toBe(organization.id);
    expect(organization.createdIn.write({ name: "other" }, acme)).toEqual({ name: "acme" });
    expect(pkg.createdIn.id).toBe(pkg.id);
    const listedIn = pkg.listedIn === "everything" ? expect.unreachable("packages are listed under a scope") : pkg.listedIn;
    expect(listedIn.write({ scope: "@other" }, { id: "@acme", reach: "@acme", parts: { scope: "@acme" } })).toEqual({ scope: "@acme" });
  });

  test("each function needs its permission: only administering changes, removes, or sets up a package", () => {
    expect(organization.permissions).toEqual(["read"]);
    expect(organization.requires).toEqual({ create: "read", get: "read", list: "read", update: "read", remove: "read" });
    expect(organization.operations).toEqual({});
    expect(pkg.permissions).toEqual(["publish", "administer"]);
    expect(pkg.requires).toEqual({ create: "publish", get: "publish", list: "publish", update: "administer", remove: "administer" });
    expect(Option.map(pkg.setup, (setup) => setup.requires)).toEqual(Option.some("administer"));
    expect(pkg.operations).toEqual({});
  });
});
