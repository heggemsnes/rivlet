/**
 * What is in a `.rivlet.json` file. Loose on purpose: TypeScript reads an imported JSON file with
 * plain strings where the format has fixed words, and the engine checks every field anyway and says
 * what is wrong. `docs/format.md` has the whole format.
 */
export type RivletDocument = {
  version: number;
  name?: string;
  artboard: { width: number; height: number; background?: string | null };
  nodes?: readonly object[];
  timelines?: readonly object[];
  components?: readonly object[];
  stateMachine?: object | null;
};

type Input = { name: string; type: string };
type Machine = { inputs?: Input[] | null; listeners?: { action: Record<string, { input: string }> }[] | null };

const machineOf = (doc: RivletDocument): Machine => (doc.stateMachine ?? {}) as Machine;

export function hasInput(doc: RivletDocument, name: string, type: string): boolean {
  return (machineOf(doc).inputs ?? []).some((i) => i.name === name && i.type === type);
}

/** The inputs that the document's own listeners set. */
export function listenedInputs(doc: RivletDocument): Set<string> {
  return new Set((machineOf(doc).listeners ?? []).flatMap((l) => Object.values(l.action).map((a) => a.input)));
}

const HOST_INPUTS = [["isHovered", "bool"], ["clickTrigger", "trigger"], ["Visible", "bool"]] as const;

/**
 * The inputs that the page around an animation drives: hover, a click, and being in view. Those that
 * a listener sets are the document's own business.
 */
export function hostInputs(doc: RivletDocument): string[] {
  const listened = listenedInputs(doc);
  return HOST_INPUTS.filter(([name, type]) => hasInput(doc, name, type) && !listened.has(name)).map(([name]) => name);
}
