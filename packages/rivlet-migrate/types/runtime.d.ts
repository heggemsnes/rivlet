// The few things the package and its tests use from Node and Bun, so that it needs no type packages.
declare module "node:zlib" {
  export function inflateRawSync(data: Uint8Array, options?: { maxOutputLength?: number }): Uint8Array;
  export function deflateRawSync(data: Uint8Array): Uint8Array;
}
declare module "node:fs" {
  export function readFileSync(path: string | URL): Uint8Array<ArrayBuffer>;
}
declare module "bun:test" {
  export function test(name: string, run: () => void | Promise<void>): void;
  export function describe(name: string, run: () => void): void;
  type Matchers = {
    not: Matchers;
    toBe(value: unknown): void;
    toEqual(value: unknown): void;
    toMatchObject(value: object): void;
    toContain(value: unknown): void;
    toMatch(value: RegExp | string): void;
    toBeCloseTo(value: number, digits?: number): void;
    toBeGreaterThan(value: number): void;
    toBeLessThan(value: number): void;
    toBeUndefined(): void;
    toBeDefined(): void;
    toHaveLength(value: number): void;
    toThrow(value?: RegExp | string): void;
  };
  export function expect(value: unknown, message?: string): Matchers;
}
