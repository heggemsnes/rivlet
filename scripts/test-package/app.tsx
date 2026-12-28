// A page with one of everything that `<Rivlet>` can do. test-package.mjs uses it in a browser.
import { type ComponentType, type ReactNode, StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { RivletHandle, RivletProps } from "rivlet-web/react";
import bell from "../../demo/animations/bell.rivlet.json";
import compass from "../../demo/animations/compass.rivlet.json";
import paperPlane from "../../demo/animations/paper-plane.rivlet.json";
import rocket from "../../demo/animations/rocket.rivlet.json";
import spark from "../../demo/animations/spark.rivlet.json";

type Hooks = { handles: Record<string, RivletHandle | null>; states: Record<string, string[]>; renders: Record<string, number>; errors: string[] };
declare global {
  interface Window { hooks: Hooks }
}
const hooks: Hooks = { handles: {}, states: {}, renders: {}, errors: [] };
window.hooks = hooks;

export function mount(Component: ComponentType<RivletProps & { ref?: (handle: RivletHandle | null) => void }>): void {
  /** `<Rivlet>` with its handle and its states where the test can see them. */
  const Watched = ({ name, ...props }: RivletProps & { name: string }): ReactNode => (
    <Component
      id={name}
      style={{ width: 160 }}
      ref={(handle) => { hooks.handles[name] = handle; }}
      onStateChange={(state) => (hooks.states[name] ??= []).push(state)}
      {...props}
    />
  );

  function Controlled(): ReactNode {
    const [on, setOn] = useState(false);
    return (
      <section>
        <button id="toggle" type="button" onClick={() => setOn(!on)}>Toggle</button>
        <Watched name="controlled" data={compass} inputs={{ isHovered: on }} />
      </section>
    );
  }

  function Card({ name, data }: { name: string; data: NonNullable<RivletProps["data"]> }): ReactNode {
    const card = useRef<HTMLElement>(null);
    hooks.renders[name] = (hooks.renders[name] ?? 0) + 1;
    return (
      <article ref={card} style={{ display: "flex", width: 400, background: "#eee" }}>
        <Watched name={name} data={data} hoverTarget={card} />
        <p id={`${name}-text`}>Text <a id={`${name}-link`} href="#card">with a link</a></p>
      </article>
    );
  }

  function Swapped(): ReactNode {
    const [data, setData] = useState<RivletProps["data"]>(undefined);
    return (
      <section>
        <button id="swap" type="button" onClick={() => setData(data === compass ? rocket : compass)}>Swap</button>
        <Watched name="swapped" data={data} />
      </section>
    );
  }

  function App(): ReactNode {
    const [gone, setGone] = useState(false);
    if (gone) return <p id="gone">Gone</p>;
    return (
      <>
        <button id="leave" type="button" onClick={() => setGone(true)}>Leave</button>
        <Watched name="data" data={compass} className="mine" aria-label="A compass" data-extra="1" />
        <Watched name="src" src="animations/compass.rivlet.json" />
        <Watched name="still" data={compass} autoInteract={false} />
        <Controlled />
        <Card name="card" data={compass} />
        <Card name="listening" data={spark} />
        <Watched name="click" data={bell} />
        <Watched name="paused" data={paperPlane} autoplay={false} />
        <Swapped />
        <Watched name="broken" data='{"version":1,"artboard":{"width":1,"height":1},"nodes":[{"id":"a","type":"blob"}]}' onError={(error) => hooks.errors.push(String(error))} />
        <div style={{ width: 900 }}><Watched name="unsized" data={compass} style={undefined} /></div>
        <div style={{ width: 200 }}><Watched name="capped" src="animations/compass.rivlet.json" style={undefined} /></div>
        <div style={{ height: 2000 }} />
        <Watched name="visible" data={rocket} playWhenVisible visibleDelay={50} />
        <Watched name="held" data={paperPlane} playWhenVisible />
      </>
    );
  }

  createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
}
