import { lazy, Suspense, type ComponentProps } from "react";

function loadDiagram() {
  // Start layout engine and renderer downloads together on first use.
  void import("elkjs/lib/elk.bundled.js").catch(() => {});
  return import("./Diagram");
}
export function preloadDiagram() {
  void loadDiagram().catch(() => {});
}
const Diagram = lazy(() =>
  loadDiagram().catch(() => ({
    default: () => <p role="alert">Diagram unavailable. Reload to retry.</p>,
  })),
);

export default function Graph(
  props: ComponentProps<typeof import("./Diagram").default>,
) {
  return (
    <Suspense fallback={<p role="status">Loading diagram…</p>}>
      <Diagram {...props} />
    </Suspense>
  );
}
