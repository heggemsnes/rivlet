/** Something that the user can put right. Its message is all they need to see. */
export class Problem extends Error {}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
