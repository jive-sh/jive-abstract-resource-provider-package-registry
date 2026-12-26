# jive-resource-provider-package-registry

The Jive resource provider for package registries. It defines what every package registry looks like to Jive: its
resource types (the organizations publishing on it and their packages), the fields each one takes and returns, the
permissions a grant can give on it, and the functions a connector exposes for it. A connector for a real system, such as
`jive-connector-npm`, implements it, so Jive creates a package and lets its CI workflow publish it the same way on every
registry, and the Jive app shows the same names for these resources on every package registry connector's page.

This package extends [`jive-abstract-resource-provider`](https://www.npmjs.com/package/jive-abstract-resource-provider),
which defines `defineResourceProvider` and builds and validates resource provider contracts with the
`jive-resource-provider` CLI. Signing in, the gate that checks every call, and the `jive-connector` CLI that builds a
connector belong to [jive-abstract-connector](https://github.com/jive-sh/jive-abstract-connector), which defines
`defineConnector`.

## Resource types

| Type | Label | Module | Is | Permissions |
| --- | --- | --- | --- | --- |
| `organization` | Organizations | `organizations` | An organization that publishes packages under its scope | `read` (create, get, list, update, remove) |
| `package` | Packages | `packages` | A package on the registry, and the CI workflows allowed to publish it | `publish` (create, get, list), `administer` (update, remove) |

An organization's id is its scope without the `@` (`acme`). A package's id is its name as the registry takes a new one,
lowercase: `@acme/site`, in the reach of its scope `@acme`, or `site`, in the reach `unscoped`. A name the registry
wouldn't take is refused, so it can't reach another package's address. A package's `publishers` are the CI workflows
that may publish it by their own identity, with no registry token; each one read back is `validated` once it has
published.

A Jive workflow declares a named `package` and the permissions it needs. Its organization binds that name to a
package on its own registry connector. The package's trusted publishers separately identify which CI jobs may publish it.

The definition is in `src/internal/public/package-registry.ts`.

## Implementing it

A connector lists this provider with every other provider its account offers, under one sign-in:

```ts
import { defineConnector } from "jive-abstract-connector";
import { packageRegistry } from "jive-resource-provider-package-registry";

export const connector = defineConnector({ providers: [packageRegistry], system });
```

Its component then exposes `PackageRegistryComponentApi`, and the connector's build fails when the component's
functions differ from it.
