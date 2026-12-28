import type { Document, MigrationResult, MigrationWarning, Node, RivletDocument, SourceFormat } from "./types.js";

/** Collects warnings. The same one is only given once for each place, and only so many of a kind. */
export class Report {
  readonly warnings: MigrationWarning[] = [];
  private readonly given = new Set<string>();
  private readonly perCode = new Map<string, number>();

  warn(code: string, message: string, path?: string): void {
    const key = `${code}\n${message}\n${path ?? ""}`;
    if (this.given.has(key)) return;
    this.given.add(key);
    const count = (this.perCode.get(code) ?? 0) + 1;
    this.perCode.set(code, count);
    if (count === MAX_PER_CODE + 1) this.warnings.push({ code, message: "There are more warnings of this kind, left out here." });
    if (count <= MAX_PER_CODE) this.warnings.push({ code, message, ...(path !== undefined && { path }) });
  }
}
const MAX_PER_CODE = 20;

const countNodes = (nodes: readonly Node[]): number => nodes.reduce((sum, node) => sum + 1 + countNodes(node.children ?? []), 0);

export function result(document: Document, sourceFormat: SourceFormat, warnings: MigrationWarning[]): MigrationResult {
  const drawings = [document, ...(document.components ?? [])];
  return {
    document: document satisfies RivletDocument,
    sourceFormat,
    warnings,
    stats: {
      nodes: drawings.reduce((sum, d) => sum + countNodes(d.nodes), 0),
      timelines: drawings.reduce((sum, d) => sum + d.timelines.length, 0),
      components: document.components?.length ?? 0,
      states: document.stateMachine?.states.length ?? 0,
      inputs: document.stateMachine?.inputs.length ?? 0,
    },
  };
}
