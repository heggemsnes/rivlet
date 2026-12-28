/**
 * Reads the bytes of a `.riv` file: a header, a table that says how newer properties are stored, and
 * a flat stream of objects. Objects belong together by their order, as in the Rive runtime: what
 * follows an artboard is in it, what follows a keyed property is keyframes for it, and so on.
 */
import { Prop, Type } from "./keys.js";
import { type Backing, isA, knownBacking, typeName } from "./schema.js";

export type RivValue = number | Uint8Array;

const decoder = new TextDecoder();
/** What an id is when it points at nothing. */
const NO_ID = 0xffffffff;

export class RivObject {
  constructor(
    readonly type: number,
    private readonly properties: ReadonlyMap<number, RivValue>,
  ) {}

  get typeName(): string {
    return typeName(this.type) ?? `type ${this.type}`;
  }
  is(type: number): boolean {
    return isA(this.type, type);
  }
  has(property: number): boolean {
    return this.properties.has(property);
  }
  /** Properties that equal their default are not in the file. */
  number(property: number, fallback: number): number {
    const value = this.properties.get(property);
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  }
  flag(property: number, fallback: boolean): boolean {
    return this.number(property, fallback ? 1 : 0) !== 0;
  }
  /** A reference to another object, or -1 for none. */
  id(property: number, fallback = -1): number {
    const value = this.number(property, fallback);
    return value >= NO_ID ? -1 : value;
  }
  text(property: number): string {
    const value = this.properties.get(property);
    return value instanceof Uint8Array ? decoder.decode(value) : "";
  }
}

export type RivKeyedProperty = { property: number; frames: RivObject[] };
export type RivKeyedObject = { objectId: number; properties: RivKeyedProperty[] };
export type RivAnimation = { object: RivObject; keyed: RivKeyedObject[] };
export type RivTransition = { object: RivObject; conditions: RivObject[] };
export type RivState = { object: RivObject | null; transitions: RivTransition[]; blends: RivObject[] };
export type RivLayer = { object: RivObject; states: RivState[] };
export type RivListener = { object: RivObject; types: RivObject[]; actions: RivObject[] };
export type RivMachine = { object: RivObject; inputs: (RivObject | null)[]; layers: RivLayer[]; listeners: RivListener[] };

/** Ids in a file are places in `slots`; the artboard itself is number 0. */
export type RivArtboard = { object: RivObject; slots: (RivObject | null)[]; animations: RivAnimation[]; machines: RivMachine[] };

export type RivFile = {
  major: number;
  minor: number;
  artboards: RivArtboard[];
  /** How many there are of each type, by name. */
  counts: Map<string, number>;
  types(): { type: number; name: string; count: number }[];
  /** Core types that are newer than this reader. */
  unknownTypes: Map<number, number>;
  /** Set when the rest of the file could not be read. */
  stopped?: string;
};

class OutOfBytes extends Error {}

class Reader {
  at = 0;
  private readonly view: DataView;
  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get done(): boolean {
    return this.at >= this.bytes.length;
  }
  private take(size: number): number {
    const from = this.at;
    if (size > this.bytes.length - from) throw new OutOfBytes("the file ends too early");
    this.at += size;
    return from;
  }
  /** LEB128. Sums instead of shifts, since file ids are wider than 32 bits. */
  varuint(): number {
    let value = 0;
    for (let scale = 1; ; scale *= 128) {
      const byte = this.view.getUint8(this.take(1));
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      if (scale > 2 ** 63) throw new OutOfBytes("a number is too long");
    }
  }
  uint32(): number {
    return this.view.getUint32(this.take(4), true);
  }
  value(backing: Backing): RivValue {
    switch (backing) {
      case "uint":
        return this.varuint();
      case "float":
        return this.view.getFloat32(this.take(4), true);
      case "color":
        return this.uint32();
      case "string": {
        const size = this.varuint();
        const from = this.take(size);
        return this.bytes.subarray(from, from + size);
      }
    }
  }
}

export function isRiv(bytes: Uint8Array): boolean {
  return bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x56 && bytes[3] === 0x45;
}

const BACKINGS: readonly Backing[] = ["uint", "string", "float", "color"];

function readTable(reader: Reader): Map<number, Backing> {
  const keys: number[] = [];
  for (let key = reader.varuint(); key !== 0; key = reader.varuint()) keys.push(key);
  const table = new Map<number, Backing>();
  let bits = 0;
  keys.forEach((key, i) => {
    // Two bits for each key, and only four keys to a 32-bit word.
    if (i % 4 === 0) bits = reader.uint32();
    table.set(key, BACKINGS[(bits >> ((i % 4) * 2)) & 3] ?? "uint");
  });
  return table;
}

/** Puts each object where it belongs, given all that came before it. */
class Assembler {
  readonly artboards: RivArtboard[] = [];
  private animation?: RivAnimation;
  private keyed?: RivKeyedObject;
  private property?: RivKeyedProperty;
  private machine?: RivMachine;
  private layer?: RivLayer;
  private state?: RivState;
  private transition?: RivTransition;
  private listener?: RivListener;

  add(object: RivObject): void {
    if (object.type === Type.Artboard) {
      this.artboards.push({ object, slots: [object], animations: [], machines: [] });
      this.animation = this.keyed = this.property = undefined;
      this.machine = this.layer = this.state = this.transition = this.listener = undefined;
      return;
    }
    const board = this.artboards.at(-1);
    if (!board) return;
    if (object.is(Type.Component) || object.is(Type.KeyFrameInterpolator)) board.slots.push(object);
    else if (object.is(Type.LinearAnimation)) board.animations.push((this.animation = { object, keyed: [] }));
    else if (object.is(Type.KeyedObject)) this.animation?.keyed.push((this.keyed = { objectId: object.id(Prop.objectId, 0), properties: [] }));
    else if (object.is(Type.KeyedProperty)) this.keyed?.properties.push((this.property = { property: object.id(Prop.propertyKey), frames: [] }));
    else if (object.is(Type.KeyFrame)) this.property?.frames.push(object);
    else this.addToMachine(board, object);
  }

  private addToMachine(board: RivArtboard, object: RivObject): void {
    if (object.is(Type.StateMachine)) {
      board.machines.push((this.machine = { object, inputs: [], layers: [], listeners: [] }));
      this.layer = this.state = this.transition = this.listener = undefined;
    } else if (object.is(Type.StateMachineInput)) this.machine?.inputs.push(object);
    else if (object.is(Type.StateMachineLayer)) {
      this.machine?.layers.push((this.layer = { object, states: [] }));
    } else if (object.is(Type.LayerState)) this.addState(object);
    else if (object.is(Type.StateTransition)) this.state?.transitions.push((this.transition = { object, conditions: [] }));
    else if (object.is(Type.TransitionCondition)) this.transition?.conditions.push(object);
    else if (object.is(Type.BlendAnimation)) this.state?.blends.push(object);
    else if (object.is(Type.StateMachineListener)) this.machine?.listeners.push((this.listener = { object, types: [], actions: [] }));
    else if (object.is(Type.ListenerInputType)) this.listener?.types.push(object);
    else if (object.is(Type.ListenerAction)) this.listener?.actions.push(object);
  }

  private addState(object: RivObject | null): void {
    this.layer?.states.push((this.state = { object, transitions: [], blends: [] }));
  }

  /** An object of an unknown type still takes up a number, so that the ids after it stay right. */
  addUnknown(): void {
    if (this.layer) this.addState(null);
    else if (this.machine) this.machine.inputs.push(null);
    else if (!this.property) this.artboards.at(-1)?.slots.push(null);
  }
}

export function readRiv(bytes: Uint8Array): RivFile {
  if (!isRiv(bytes)) throw new Error('not a .riv file: it does not start with "RIVE"');
  const reader = new Reader(bytes);
  reader.at = 4;
  const [major, minor] = [reader.varuint(), reader.varuint()];
  if (major !== 7) throw new Error(`this .riv file has format version ${major}.${minor}; only version 7 can be read`);
  reader.varuint(); // the file's id
  const table = readTable(reader);

  const assembler = new Assembler();
  const keys = new Map<string, number>();
  const file: RivFile = {
    major,
    minor,
    artboards: assembler.artboards,
    counts: new Map(),
    types: () => [...file.counts].map(([name, count]) => ({ type: keys.get(name)!, name, count })),
    unknownTypes: new Map(),
  };
  try {
    while (!reader.done) {
      const type = reader.varuint();
      const properties = new Map<number, RivValue>();
      for (let key = reader.varuint(); key !== 0; key = reader.varuint()) {
        const backing = knownBacking(key) ?? table.get(key);
        if (!backing) throw new OutOfBytes(`property ${key} is unknown and not in the file's own table`);
        properties.set(key, reader.value(backing));
      }
      const name = typeName(type);
      if (name) {
        keys.set(name, type);
        file.counts.set(name, (file.counts.get(name) ?? 0) + 1);
        assembler.add(new RivObject(type, properties));
      } else {
        file.unknownTypes.set(type, (file.unknownTypes.get(type) ?? 0) + 1);
        assembler.addUnknown();
      }
    }
  } catch (error) {
    if (!(error instanceof OutOfBytes)) throw error;
    file.stopped = `${error.message} (at byte ${reader.at})`;
  }
  return file;
}
