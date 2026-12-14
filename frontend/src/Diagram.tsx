import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
} from "lucide-react";
import { traceLevels } from "./trace";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Panel,
  useReactFlow,
  Position,
  MarkerType,
  BaseEdge,
  getBezierPath,
  type EdgeProps,
  type Node,
  type Edge,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { Link } from "./model";
type Item = { id: string; title: string; detail: string; action: string };

function TraceEdge(props: EdgeProps) {
  const [path, labelX, labelY] = getBezierPath(props);
  const step = Number(props.data?.step);
  return (
    <g className="traceLink" style={{ "--step": step } as CSSProperties}>
      <BaseEdge
        path={path}
        labelX={labelX}
        labelY={labelY}
        label={props.label}
        labelStyle={props.labelStyle}
        labelBgStyle={props.labelBgStyle}
        markerEnd={props.markerEnd}
        style={props.style}
      />
      <path
        className="traceInk"
        data-step={step}
        data-clock={props.data?.clock ? "true" : undefined}
        d={path}
        pathLength={1}
      />
    </g>
  );
}
const edgeTypes = { trace: TraceEdge };

function ScreenControl({
  expanded,
  toggle,
}: {
  expanded: boolean;
  toggle: () => void;
}) {
  const { fitView } = useReactFlow();
  const previous = useRef(expanded);
  useEffect(() => {
    if (previous.current === expanded) return;
    previous.current = expanded;
    // Let React Flow measure the resized canvas before fitting its nodes.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => void fitView({ padding: 0.16 }));
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, fitView]);
  const label = expanded ? "Exit full screen" : "Full screen";
  return (
    <Panel position="top-right">
      <button
        type="button"
        className="screenToggle"
        onClick={toggle}
        title={label}
        aria-label={label}
      >
        {expanded ? <Minimize /> : <Maximize />}
      </button>
    </Panel>
  );
}

type Layout = {
  nodes: Node[];
  edges: Edge[];
  levels: Link[][];
  names: Map<string, string>;
};
function Playback({
  layout,
  children,
  focusOnLoad,
}: {
  layout: Layout;
  children: (ready: () => void) => ReactNode;
  focusOnLoad: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const endTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(endTimer.current), []);
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const [paused, pause] = useState(false);
  const [finished, finish] = useState(false);
  const [step, seek] = useState(0);
  const [reduced, reduce] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const { levels, names } = layout;
  const count = levels.length;
  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => reduce(motion.matches);
    motion.addEventListener("change", update);
    return () => motion.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!ready || !panel.current) return;
    const el = panel.current;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.intersectionRatio >= 0.35),
      { threshold: 0.35 },
    );
    observer.observe(el);
    if (
      focusOnLoad &&
      (el.getBoundingClientRect().bottom > window.innerHeight ||
        el.getBoundingClientRect().top <
          (el.closest("main")?.getBoundingClientRect().top ?? 0))
    )
      el.scrollIntoView({
        block: "start",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    return () => observer.disconnect();
  }, [ready, focusOnLoad]);
  const duration = Math.max(180, Math.min(1100, Math.round(12500 / count)));
  const done = finished || reduced;
  const level = levels[step];
  const current = level[0];
  const destinations = [
    ...new Set(level.map((edge) => names.get(edge.target))),
  ];
  return (
    <div
      ref={panel}
      className="tracePanel"
      data-playback={
        done
          ? "done"
          : !ready
            ? "waiting"
            : paused || !visible
              ? "paused"
              : "playing"
      }
      style={{ "--interval": duration + "ms" } as CSSProperties}
      onAnimationStart={(event) => {
        if (
          event.animationName === "traceDraw" &&
          (event.target as SVGPathElement).dataset.clock
        )
          seek(Number((event.target as SVGPathElement).dataset.step));
      }}
      onAnimationEnd={(event) => {
        if (
          event.animationName === "traceDraw" &&
          (event.target as SVGPathElement).dataset.clock &&
          Number((event.target as SVGPathElement).dataset.step) === count - 1
        )
          endTimer.current = window.setTimeout(() => finish(true), 400);
      }}
    >
      {!reduced && (
        <div className="traceBar">
          <span className="traceCount">
            Level {done ? count : step + 1} / {count}
          </span>
          <span className="traceCaption">
            {done ? (
              "All visible paths shown"
            ) : level.length > 1 ? (
              <>
                {level.length} paths · {destinations.slice(0, 3).join(", ")}
                {destinations.length > 3
                  ? " +" + (destinations.length - 3) + " more"
                  : ""}
              </>
            ) : (
              <>
                {names.get(current.source)} → {names.get(current.target)} ·{" "}
                {current.action}
              </>
            )}
          </span>
          {done ? (
            <button
              onClick={() => {
                clearTimeout(endTimer.current);
                seek(0);
                pause(false);
                finish(false);
              }}
            >
              <RotateCcw />
              Replay
            </button>
          ) : (
            <>
              <button onClick={() => pause(!paused)}>
                {paused ? (
                  <>
                    <Play />
                    Resume
                  </>
                ) : (
                  <>
                    <Pause />
                    Pause
                  </>
                )}
              </button>
              <button onClick={() => finish(true)}>
                <SkipForward />
                Show all
              </button>
            </>
          )}
        </div>
      )}
      {children(() => setReady(true))}
    </div>
  );
}
export default function Graph({
  impact = false,
  items,
  links,
  onPick,
}: {
  impact?: boolean;
  items: Item[];
  links: Link[];
  onPick: (id: string) => void;
}) {
  const [failed, fail] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const [expanded, expand] = useState(false);
  useEffect(() => {
    if (!impact) return;
    const changed = () => expand(document.fullscreenElement === canvas.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, [impact]);
  async function toggleScreen() {
    const el = canvas.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      await document.exitFullscreen().catch(() => {});
    } else if (expanded) {
      expand(false);
    } else {
      try {
        await el.requestFullscreen();
      } catch {
        // Embedded browsers and some phones only support a viewport-sized view.
        expand(true);
      }
    }
  }
  useEffect(() => {
    const el = canvas.current;
    if (!expanded || !el) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") void toggleScreen();
    };
    document.addEventListener("keydown", key);
    const outside: Element[] = [];
    if (!document.fullscreenElement) {
      for (
        let node: Element = el;
        node.parentElement;
        node = node.parentElement
      ) {
        for (const sibling of node.parentElement.children) {
          if (sibling !== node && !sibling.hasAttribute("inert")) {
            sibling.setAttribute("inert", "");
            outside.push(sibling);
          }
        }
      }
    }
    return () => {
      document.removeEventListener("keydown", key);
      outside.forEach((node) => node.removeAttribute("inert"));
    };
  }, [expanded]);
  const cap = impact ? 301 : 300;
  const [layout, set] = useState<Layout>();
  const signature = JSON.stringify([items, links, impact]);
  useEffect(() => {
    let live = true;
    set(undefined);
    fail(false);
    const run = async () => {
      const ELK = (await import("elkjs/lib/elk.bundled.js")).default;
      const visible = items.slice(0, cap),
        ids = new Set(visible.map((n) => n.id));
      const eligible = links.filter(
        (e) => ids.has(e.source) && ids.has(e.target),
      );
      const levels = impact ? traceLevels([...ids], eligible, 1000) : [];
      const routes = impact ? levels.flat() : eligible.slice(0, 1000);
      const timing = levels.flatMap((level, step) =>
        level.map((_, i) => ({ step, clock: i === 0 })),
      );
      const arrivals = new Map<string, number>();
      if (visible.length) arrivals.set(visible[0].id, 0);
      routes.forEach((e, i) => {
        if (!arrivals.has(e.source)) arrivals.set(e.source, 0);
        if (impact && !arrivals.has(e.target))
          arrivals.set(e.target, timing[i].step + 1);
      });
      const output = await new ELK().layout({
        id: "root",
        layoutOptions: {
          "elk.algorithm": "layered",
          "elk.direction": "RIGHT",
          "elk.layered.spacing.nodeNodeBetweenLayers": "125",
          "elk.spacing.nodeNode": "16",
          "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
        },
        children: visible.map((n) => ({ id: n.id, width: 174, height: 68 })),
        edges: routes.map((e, i) => ({
          id: "e" + i,
          sources: [e.source],
          targets: [e.target],
        })),
      });
      if (!live) return;
      const nodes: Node[] = visible.map((n, i) => ({
        id: n.id,
        position: { x: output.children![i].x!, y: output.children![i].y! },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        className: "kind-" + n.action,
        style: impact
          ? ({ "--arrival": arrivals.get(n.id) ?? 0 } as CSSProperties)
          : undefined,
        data: {
          label: (
            <>
              <strong>{n.title}</strong>
              <small>{n.detail}</small>
            </>
          ),
        },
      }));
      const edges: Edge[] = routes.map((e, i) => ({
        ...e,
        id: "e" + i,
        type: impact ? "trace" : "default",
        data: timing[i],
        label: e.action,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: impact ? "#ef4444" : undefined,
        },
        labelStyle: { fill: "#182736", fontWeight: 600 },
        labelBgStyle: { fill: "#fff", fillOpacity: 0.96 },
        style: {
          stroke: impact
            ? "#ef4444"
            : e.action === "CASCADE"
              ? "#91a1ba"
              : "#ce923a",
          strokeWidth: impact ? 2.6 : 1.5,
          strokeDasharray:
            (impact && !e.action.startsWith("SET") && e.action !== "BLOCKED") ||
            e.action === "CASCADE"
              ? ""
              : "6 4",
        },
      }));
      set({
        nodes,
        edges,
        levels,
        names: new Map(
          visible.map((n) => [
            n.id,
            n.title +
              (n.detail.includes(" · ") && n.action !== "GROUP"
                ? " " + n.detail.split(" · ")[1]
                : ""),
          ]),
        ),
      });
    };
    run().catch(() => {
      if (live) fail(true);
    });
    return () => {
      live = false;
    };
  }, [signature]);
  const render = (ready?: () => void) => (
    <div className="diagram">
      {(items.length > cap || links.length > 1000) && (
        <span>
          Diagram limited to 300 nodes and 1,000 links. Narrow the filter for
          detail.
        </span>
      )}
      {!layout && (
        <p role="status">
          {failed
            ? "Diagram unavailable. Review the row details below."
            : "Drawing diagram…"}
        </p>
      )}
      {layout && (
        <ReactFlow
          key={signature}
          nodes={layout.nodes}
          edges={layout.edges}
          edgeTypes={edgeTypes}
          onInit={ready}
          fitView
          fitViewOptions={{ padding: impact ? 0.16 : 0.08 }}
          nodesDraggable={false}
          nodesConnectable={false}
          onNodeClick={(_, n) => onPick(n.id)}
          minZoom={0.06}
          maxZoom={1.8}
        >
          <Background gap={18} />
          {impact && (
            <ScreenControl expanded={expanded} toggle={toggleScreen} />
          )}
          {!impact && <Controls />}
          {items.length > 15 && <MiniMap />}
        </ReactFlow>
      )}
    </div>
  );
  if (!impact) return render();
  return (
    <div ref={canvas} className="impactCanvas" data-expanded={expanded}>
      {layout?.levels.length ? (
        <Playback
          key={signature}
          layout={layout}
          focusOnLoad={items[0]?.id === "action:delete"}
        >
          {render}
        </Playback>
      ) : (
        render()
      )}
    </div>
  );
}
