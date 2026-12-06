import type { OrnamentModule } from "./contract.ts";

export interface ModuleRegistry {
  readonly modules: readonly OrnamentModule[];
  get(id: string): OrnamentModule | undefined;
  /** Throws when the id is unknown, e.g. a project saved by a module this build does not ship. */
  require(id: string): OrnamentModule;
}

const MODULE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/**
 * The registry is a value the app builds from the modules it ships, not a
 * global that modules add themselves to: core never imports a module, and a
 * test can build a registry of fakes.
 */
export function createModuleRegistry(modules: readonly OrnamentModule[]): ModuleRegistry {
  const byId = new Map<string, OrnamentModule>();
  for (const module of modules) {
    if (!MODULE_ID.test(module.id)) throw new Error(`Module id "${module.id}" must be kebab-case.`);
    if (byId.has(module.id)) throw new Error(`Module id "${module.id}" is registered twice.`);
    byId.set(module.id, module);
  }
  return {
    modules: [...byId.values()],
    get: (id) => byId.get(id),
    require: (id) => {
      const module = byId.get(id);
      if (!module) throw new Error(`No ornament module "${id}" in this build.`);
      return module;
    },
  };
}
