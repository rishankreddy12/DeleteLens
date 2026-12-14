import { lazy, Suspense, type ComponentProps } from "react";
import { RecoveryBoundary } from "./Recovery";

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
    default: () => (
      <div role="alert" className="loadFailure">
        Diagram unavailable. Save any edits before reloading.
        <button onClick={() => location.reload()}>Reload page</button>
      </div>
    ),
  })),
);

export default function Graph(
  props: ComponentProps<typeof import("./Diagram").default>,
) {
  return (
    <RecoveryBoundary diagram>
      <Suspense fallback={<p role="status">Loading diagram…</p>}>
        <Diagram {...props} />
      </Suspense>
    </RecoveryBoundary>
  );
}
