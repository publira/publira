const DECLARATION_FILE = /\.d\.[cm]?ts$/u;

/** The sources rolldown-plugin-dts writes a declaration for. */
const TYPESCRIPT_SOURCE = /\.(?<format>[cm]?)tsx?$/u;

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

/** rolldown's normalized input options; the plugin reads only the entries. */
interface NormalizedInputOptions {
  readonly input: readonly string[] | Readonly<Record<string, string>>;
}

/** rolldown's normalized output options; the plugin reads none of them. */
interface NormalizedOutputOptions {
  readonly dir?: string;
}

/** The parts of rolldown's plugin context each hook calls. */
interface PluginContext {
  emitFile: (file: { id: string; name?: string; type: "chunk" }) => string;
  error: (message: string) => never;
  resolve: (source: string) => Promise<{ id: string } | null>;
}

const isTypeScriptSource = (id: string): boolean =>
  TYPESCRIPT_SOURCE.test(id) && !DECLARATION_FILE.test(id);

/**
 * Emits the declaration chunk of every TypeScript entry, and fails the build
 * when an entry chunk still has no declaration chunk beside it.
 *
 * rolldown resolves the entries concurrently, so an entry that another entry
 * imports can start loading as that entry's dependency, before it is known to
 * be an entry. rolldown-plugin-dts decides whether to emit an entry's
 * declaration from `getModuleInfo(id).isEntry` while the module transforms,
 * reads `false` then, and leaves the declaration out; the build still reports
 * success. This plugin takes the entries from the input options instead,
 * resolved before any module loads, and emits each one's declaration chunk
 * once its source has transformed, which is when rolldown-plugin-dts has
 * registered the source it generates the declaration from. The chunk has the
 * id and the name rolldown-plugin-dts gives it, so rolldown merges it with the
 * one rolldown-plugin-dts emits when it reads the flag in time.
 *
 * The declaration chunk of the entry named `name` is named `${name}.d`, which
 * is what the check after the build compares.
 */
export const requireEntryDeclarations = () => {
  /** Each resolved TypeScript entry, and the name the input options give it. */
  const entries = new Map<string, string | undefined>();

  return {
    async buildStart(
      this: Pick<PluginContext, "resolve">,
      options: NormalizedInputOptions
    ) {
      entries.clear();

      const inputs: [string | undefined, string][] = Array.isArray(
        options.input
      )
        ? options.input.map((id) => [undefined, id])
        : Object.entries(options.input);

      await Promise.all(
        inputs.map(async ([name, id]) => {
          // The same resolution rolldown-plugin-dts makes for the names.
          const resolved =
            (await this.resolve(id)) ??
            (id.startsWith("./") ? null : await this.resolve(`./${id}`));

          const resolvedId = resolved?.id ?? id;

          if (isTypeScriptSource(resolvedId)) {
            entries.set(resolvedId, name);
          }
        })
      );
    },

    generateBundle(
      this: Pick<PluginContext, "error">,
      _options: NormalizedOutputOptions,
      bundle: Record<string, OutputAsset | OutputChunk>
    ) {
      const declared = new Set<string>();
      const entryChunks: OutputChunk[] = [];

      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk" || !output.isEntry) {
          continue;
        }

        if (DECLARATION_FILE.test(output.fileName)) {
          declared.add(output.name);
        } else if (
          output.facadeModuleId !== null &&
          isTypeScriptSource(output.facadeModuleId)
        ) {
          entryChunks.push(output);
        }
      }

      const missing: string[] = [];

      for (const { facadeModuleId, fileName, name } of entryChunks) {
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

    transform(
      this: Pick<PluginContext, "emitFile">,
      _code: string,
      id: string
    ) {
      if (!entries.has(id)) {
        return;
      }

      const name = entries.get(id);

      this.emitFile({
        id: id.replace(TYPESCRIPT_SOURCE, ".d.$<format>ts"),
        name: name === undefined ? undefined : `${name}.d`,
        type: "chunk",
      });
    },
  };
};
