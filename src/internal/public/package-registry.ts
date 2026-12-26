import { v } from "convex/values";
import { defineResourceProvider, defineResourceType, isSafeId, segmentedId, type IdFormat, type ParsedId, type ProviderComponentApi } from "jive-abstract-resource-provider";

const NAME = /^[a-z0-9][a-z0-9._-]{0,213}$/;

/**
 * "@acme/site" or "site", as npm takes a new package's name: lowercase, so an old name in capitals is refused rather than
 * read as another package's. One without a scope is in the reach "unscoped".
 */
const packageName: IdFormat<"scope" | "name"> = {
  ofParts: ({ scope, name }) => {
    if (!NAME.test(name) || (scope !== "unscoped" && !(scope.startsWith("@") && NAME.test(scope.slice(1))))) return null;
    const parsed: ParsedId<"scope" | "name"> = { id: scope === "unscoped" ? name : `${scope}/${name}`, reach: scope, parts: { scope, name } };
    return isSafeId(parsed) ? parsed : null;
  },
  parse: (text) => {
    const [first, second, ...rest] = text.split("/");
    if (first === undefined || rest.length > 0) return null;
    return second === undefined ? packageName.ofParts({ scope: "unscoped", name: first }) : first.startsWith("@") ? packageName.ofParts({ scope: first, name: second }) : null;
  },
};

/** An organization's name is its scope without the "@". */
const organizationName = segmentedId({ parts: [{ name: "name", allowed: NAME }], ignoresCase: false, reach: "name" });
const organizationId: IdFormat<"name"> = {
  ofParts: (parts) => { const parsed = organizationName.ofParts(parts); return parsed === null ? null : { ...parsed, reach: `@${parsed.reach}` }; },
  parse: (text) => organizationId.ofParts({ name: text }),
};
const scopeId = segmentedId({ parts: [{ name: "scope", allowed: /^(?:unscoped|@[a-z0-9][a-z0-9._-]{0,213})$/ }], ignoresCase: false, reach: "scope" });

const access = v.union(v.literal("public"), v.literal("restricted"));

/** A CI workflow that may publish the package by its own identity, with no token of the registry. */
const publisher = v.object({ repository: v.object({ owner: v.string(), name: v.string() }), workflowFile: v.string(), environment: v.string() });

/** A package registry: the organizations publishing on it and their packages. */
export const packageRegistry = defineResourceProvider({
  kind: "package-registry",
  resourceTypes: {
    organization: defineResourceType({
      module: "organizations",
      label: "Organizations",
      description: "Organizations that publish packages under their scope",
      spec: v.object({ name: v.string() }),
      resource: v.object({ id: v.string(), name: v.string() }),
      changes: v.object({}),
      parent: v.object({}),
      id: organizationId,
      createdIn: { id: organizationId, read: ({ name }) => organizationId.ofParts({ name }), write: (spec, { parts }) => ({ ...spec, name: parts["name"]! }) },
      listedIn: { id: null, read: () => "everything", write: (parent) => parent },
      idAfter: () => "unchanged",
      permissions: ["read"],
      requires: { create: "read", get: "read", list: "read", update: "read", remove: "read" },
      operations: {},
    }),
    package: defineResourceType({
      module: "packages",
      label: "Packages",
      description: "Packages on the registry, and the CI workflows allowed to publish them",
      spec: v.object({ name: v.string(), access, publishers: v.array(publisher) }),
      resource: v.object({
        id: v.string(),
        name: v.string(),
        access,
        /** `validated`: it has published. `unvalidated`: waiting for its first publish, or expired: the registry doesn't say which. */
        publishers: v.array(v.object({ ...publisher.fields, status: v.union(v.literal("validated"), v.literal("unvalidated")) })),
      }),
      changes: v.object({ access: v.optional(access), publishers: v.optional(v.array(publisher)) }),
      parent: v.object({ scope: v.string() }),
      id: packageName,
      createdIn: { id: packageName, read: ({ name }) => packageName.parse(name), write: (spec, { id }) => ({ ...spec, name: id }) },
      listedIn: { id: scopeId, read: ({ scope }) => scopeId.parse(scope), write: (parent, { parts }) => ({ ...parent, scope: parts["scope"]! }) },
      idAfter: () => "unchanged",
      permissions: ["publish", "administer"],
      requires: { create: "publish", get: "publish", list: "publish", update: "administer", remove: "administer" },
      operations: {},
    }),
  },
});

/** The functions a package registry connector exposes, as the build checks them. */
export type PackageRegistryComponentApi<Name extends string | undefined = string | undefined> = ProviderComponentApi<typeof packageRegistry, Name>;
