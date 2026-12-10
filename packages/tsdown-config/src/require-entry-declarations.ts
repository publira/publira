const DECLARATION_FILE = /\.d\.[cm]?ts$/u;

/** The sources rolldown-plugin-dts writes a declaration for. */
const TYPESCRIPT_SOURCE = /\.[cm]?tsx?$/u;

interface OutputChunk {
  facadeModuleId: string | null;
  fileName: string;
  isEntry: boolean;
  name: string;
  type: "chunk";
}

interface OutputAsset {
  type: "asset";
}

/** rolldown's normalized output options; the plugin reads none of them. */
interface NormalizedOutputOptions {
  readonly dir?: string;
}

interface PluginContext {
  error: (message: string) => never;
}

/**
 * Fails the build when an entry chunk has no declaration chunk beside it.
 *
 * rolldown resolves the entries concurrently, so an entry that another entry
 * imports can start loading as that entry's dependency, before it is known to
 * be an entry. rolldown-plugin-dts decides whether to emit an entry's
 * declaration from `getModuleInfo(id).isEntry` while the module transforms,
 * reads `false` then, and leaves the declaration out; the build still reports
 * success. The declaration chunk of the entry named `name` is named
 * `${name}.d`, which is what this compares.
 */
export const requireEntryDeclarations = () => ({
  generateBundle(
    this: PluginContext,
    _options: NormalizedOutputOptions,
    bundle: Record<string, OutputAsset | OutputChunk>
  ) {
    const declared = new Set<string>();
    const entries: OutputChunk[] = [];

    for (const output of Object.values(bundle)) {
      if (output.type !== "chunk" || !output.isEntry) {
        continue;
      }

      if (DECLARATION_FILE.test(output.fileName)) {
        declared.add(output.name);
      } else if (
        output.facadeModuleId !== null &&
        TYPESCRIPT_SOURCE.test(output.facadeModuleId) &&
        !DECLARATION_FILE.test(output.facadeModuleId)
      ) {
        entries.push(output);
      }
    }

    const missing: string[] = [];

    for (const { facadeModuleId, fileName, name } of entries) {
      if (!declared.has(`${name}.d`)) {
        missing.push(`${facadeModuleId} -> ${fileName}`);
      }
    }

    if (missing.length > 0) {
      this.error(
        `No declaration file was emitted for ${missing.length} entry chunk(s):\n${missing.join("\n")}`
      );
    }
  },
  name: "publira:require-entry-declarations",
});
