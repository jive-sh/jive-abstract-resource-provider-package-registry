# jive-resource-provider-package-registry

The Jive resource provider for package registries. It defines what every package registry looks like to Jive: its
resource types (the organizations publishing on it and their packages), the fields each one takes and returns, the
permissions a grant can give on it, its cross-resource `setup` contract, and the functions a connector exposes for it. A
connector for a real system, such as `jive-connector-npm`, implements it, so Jive creates a package and lets its CI
workflow publish it the same way on every registry, and the Jive app shows the same names for these resources on every
package registry connector's page.

This package extends [`jive-abstract-resource-provider`](https://www.npmjs.com/package/jive-abstract-resource-provider),
which defines `defineResourceProvider` and builds and validates resource provider contracts with the
`jive-resource-provider` CLI. Signing in, the gate that checks every call, and the `jive-connector` CLI that builds a
connector belong to [jive-abstract-connector](https://github.com/jive-sh/jive-abstract-connector), which defines
`defineConnector`.

## Resource types

| Type | Label | Module | Is | Permissions | Setup |
| --- | --- | --- | --- | --- | --- |
| `organization` | Organizations | `organizations` | An organization that publishes packages under its scope | `read` (create, get, list, update, remove) | — |
| `package` | Packages | `packages` | A package on the registry, and the CI workflows allowed to publish it | `publish` (create, get, list), `administer` (update, remove, setup) | Required `repository` (`git-host.repository`); optional `access`, `workflowFile`, `environment` |

An organization's id is its scope without the `@` (`acme`). A package's id is its name as the registry takes a new one,
lowercase: `@acme/site`, in the reach of its scope `@acme`, or `site`, in the reach `unscoped`. A name the registry
wouldn't take is refused, so it can't reach another package's address. A package's `publishers` are the CI workflows
that may publish it by their own identity, with no registry token; each one read back is `validated` once it has
published.

### Cross-resource `package.setup`

When an organization wires a `package-registry.package` resource to a `git-host.repository` resource and deploys, the
organization calls `packages.setup` on the bound registry connector. The `setup` contract:

- authorizes on the package resource (`authorizeOn: "resource"`) with the `administer` permission;
- takes a required linked `repository` resource argument of type `git-host.repository` (`ResourceRefOf<"git-host", "repository">`, with optional `system`, `parts`, and `immutableId` for the linked repository's lasting id);
- accepts optional generic arguments: `access` (`"public" | "restricted"`), `workflowFile` (`string`), and `environment` (`string`);
- returns `ensuredOf(package.resource)` (`ready`, `inProgress`, `personNeeded`, `passkeyApproval`, or `refused`), idempotently ensuring the package exists and registering trusted publishing for the linked repository.

A Jive workflow or library declares a generic `package-registry.package` resource and the permissions it needs. Its
organization binds that resource to its chosen registry connector and wires it to the source `git-host.repository` so
deploy-time `setup` prepares the package before CI runs.

The definition is in `src/internal/public/package-registry.ts`.

## Implementing it

A connector lists this provider with every other provider its account offers, under one sign-in:

```ts
import { defineConnector } from "jive-abstract-connector";
import { packageRegistry } from "jive-resource-provider-package-registry";

export const connector = defineConnector({ providers: [packageRegistry], system });
```

Its component then exposes `PackageRegistryComponentApi`, including `packages.setup`, and the connector's build fails
when the component's functions differ from it.
