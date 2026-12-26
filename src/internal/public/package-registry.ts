import { v } from "convex/values";
import { Array as Arr, Option } from "effect";
import {
  defineResourceProvider,
  defineResourceType,
  ensuredOf,
  isSafeId,
  segmentedId,
  SETUP_DEFAULTS,
  type ComponentName,
  type IdFormat,
  type ParsedId,
  type ProviderComponentApi,
} from "jive-abstract-resource-provider";

const NAME = /^[a-z0-9][a-z0-9._-]{0,213}$/;

/**
 * "@acme/site" or "site", as a registry takes a new package's name: lowercase, so an old name in capitals is refused
 * rather than read as another package's. One without a scope is in the reach "unscoped".
 */
const packageName: IdFormat<"scope" | "name"> = {
  fromParts: ({ scope, name }) => {
    if (!NAME.test(name) || (scope !== "unscoped" && !(scope.startsWith("@") && NAME.test(scope.slice(1))))) return Option.none();
    const parsed: ParsedId<"scope" | "name"> = { id: scope === "unscoped" ? name : `${scope}/${name}`, reach: scope, parts: { scope, name } };
    return isSafeId(parsed) ? Option.some(parsed) : Option.none();
  },
  parseId: (text) => {
    const segments = text.split("/");
    if (segments.length === 1) {
      return Option.flatMap(Arr.get(segments, 0), (name) => packageName.fromParts({ scope: "unscoped", name }));
    }
    if (segments.length === 2) {
      return Option.flatMap(Option.all({ scope: Arr.get(segments, 0), name: Arr.get(segments, 1) }), ({ scope, name }) =>
        scope.startsWith("@") ? packageName.fromParts({ scope, name }) : Option.none(),
      );
    }
    return Option.none();
  },
};

/** An organization's name is its scope without the "@". */
const organizationName = segmentedId({ parts: [{ name: "name", allowed: NAME }], ignoresCase: false, reach: "name" });
const organizationId: IdFormat<"name"> = {
  fromParts: (parts) => Option.map(organizationName.fromParts(parts), (parsed) => ({ ...parsed, reach: `@${parsed.reach}` })),
  parseId: (text) => organizationId.fromParts({ name: text }),
};
const scopeId = segmentedId({ parts: [{ name: "scope", allowed: /^(?:unscoped|@[a-z0-9][a-z0-9._-]{0,213})$/ }], ignoresCase: false, reach: "scope" });

const access = v.union(v.literal("public"), v.literal("restricted"));

/** A CI workflow that may publish the package by its own identity, with no token of the registry. */
const publisher = v.object({ repository: v.object({ owner: v.string(), name: v.string() }), workflowFile: v.string(), environment: v.string() });

const packageResource = v.object({
  id: v.string(),
  name: v.string(),
  access,
  /** `validated`: it has published. `unvalidated`: waiting for its first publish, or expired: the registry doesn't say which. */
  publishers: v.array(v.object({ ...publisher.fields, status: v.union(v.literal("validated"), v.literal("unvalidated")) })),
});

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
      createdIn: { id: organizationId, readId: ({ name }) => organizationId.fromParts({ name }), write: (spec, { parts }) => ({ ...spec, name: parts.name }) },
      listedIn: "everything",
      idAfterChanges: () => "unchanged",
      permissions: ["read"],
      requires: { create: "read", get: "read", list: "read", update: "read", remove: "read" },
      operations: {},
    }),
    package: defineResourceType({
      module: "packages",
      label: "Packages",
      description: "Packages on the registry, and the CI workflows allowed to publish them",
      spec: v.object({ name: v.string(), access, publishers: v.array(publisher) }),
      resource: packageResource,
      changes: v.object({ access: v.optional(access), publishers: v.optional(v.array(publisher)) }),
      parent: v.object({ scope: v.string() }),
      id: packageName,
      createdIn: { id: packageName, readId: ({ name }) => packageName.parseId(name), write: (spec, { id }) => ({ ...spec, name: id }) },
      listedIn: { id: scopeId, readId: ({ scope }) => scopeId.parseId(scope), write: (parent, { parts }) => ({ ...parent, scope: parts.scope }) },
      idAfterChanges: () => "unchanged",
      permissions: ["publish", "administer"],
      requires: { create: "publish", get: "publish", list: "publish", update: "administer", remove: "administer" },
      setup: {
        ...SETUP_DEFAULTS,
        requires: "administer",
        resourceArguments: [{ argument: "repository", provider: "git-host", resourceType: "repository", optional: false }],
        args: {
          access: v.optional(access),
          workflowFile: v.optional(v.string()),
          environment: v.optional(v.string()),
        },
        returns: ensuredOf(packageResource),
      },
      operations: {},
    }),
  },
});

/** The functions a package registry connector exposes, as the build checks them. */
export type PackageRegistryComponentApi<Name extends ComponentName = ComponentName> = ProviderComponentApi<typeof packageRegistry, Name>;
