import type { TypertRegistryContract } from "@deepseek-ai/dsh-typert-protocol";

import { OIL_SLIDE_INVOCATIONS, PACKAGE_NAME } from "../shared/remote-contract.ts";

export const TYPERT = {
  package: PACKAGE_NAME,
  face: "host" as const,
  schemas: [],
  model: {
    services: [],
    events: [],
    objects: [],
  },
  invocations: OIL_SLIDE_INVOCATIONS,
};

export function registerOilSlideRoutes(registry: TypertRegistryContract) {
  if (!registry.getPackage(PACKAGE_NAME, "host")) {
    return registry.register(TYPERT);
  }

  // A host updated in place may still hold the manifest from its loader cache.
  // Reuse its existing routes and own only the additional endpoints.
  const invocations = TYPERT.invocations.filter(({ namespace, method }) =>
    registry.local.get(`${namespace}/${method}`) === undefined);
  if (invocations.length === 0) return () => {};
  return registry.register({
    ...TYPERT,
    package: `${PACKAGE_NAME}-additional-routes`,
    invocations,
  });
}
