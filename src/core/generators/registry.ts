import type { GenerationOutput, GeneratorContext, MazeGeneratorPlugin } from './generator';
import { huntAndKillGenerator } from './huntAndKill';
import { recursiveDfsGenerator } from './recursiveDfs';

export type { GenerationOutput, GeneratorContext, MazeGeneratorPlugin };

export const DEFAULT_GENERATOR_ID = recursiveDfsGenerator.id;

const GENERATOR_ALIASES: Record<string, string> = {
  dfs: recursiveDfsGenerator.id,
  'recursive-dfs': recursiveDfsGenerator.id,
  recursivedfs: recursiveDfsGenerator.id,
  huntandkill: huntAndKillGenerator.id,
};

class GeneratorRegistry {
  private readonly plugins = new Map<string, MazeGeneratorPlugin>();

  register(plugin: MazeGeneratorPlugin): void {
    this.plugins.set(plugin.id, plugin);
  }

  resolveId(id: string | null | undefined): string {
    if (!id) return DEFAULT_GENERATOR_ID;
    const normalized = id.trim().toLowerCase();
    const aliased = GENERATOR_ALIASES[normalized] ?? normalized;
    return this.plugins.has(aliased) ? aliased : DEFAULT_GENERATOR_ID;
  }

  get(id: string): MazeGeneratorPlugin {
    const resolved = this.resolveId(id);
    const plugin = this.plugins.get(resolved);
    if (!plugin) {
      throw new Error(`Generator "${id}" is not registered.`);
    }
    return plugin;
  }

  has(id: string): boolean {
    const normalized = id.trim().toLowerCase();
    const aliased = GENERATOR_ALIASES[normalized] ?? normalized;
    return this.plugins.has(aliased);
  }

  list(): MazeGeneratorPlugin[] {
    return Array.from(this.plugins.values());
  }
}

export const generatorRegistry = new GeneratorRegistry();
generatorRegistry.register(recursiveDfsGenerator);
generatorRegistry.register(huntAndKillGenerator);
