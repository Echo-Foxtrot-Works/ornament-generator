import { createModuleRegistry } from "@ornaments/core";
import { golfModule } from "@ornaments/module-golf";

/** Every ornament type this build ships. Adding a module is one import and one entry here. */
export const registry = createModuleRegistry([golfModule]);
