import { useRef, type ReactNode } from "react";
import { BookOpen, ChevronRight, Layers, Download, X } from "lucide-react";
import { cloud } from "./model";

const topics = {
  "Quick guide": (
    <>
      <h3>1. Open a workspace</h3>
      <p>
        Choose a workspace or create one. Add tables and records, then open
        Schema to see how the tables connect.
      </p>
      <h3>2. Preview a deletion</h3>
      <p>
        In Records, select one or more rows and choose Preview deletion. The
        preview leaves your records unchanged.
      </p>
      <h3>3. Follow the red arrows</h3>
      <p>
        Each step highlights one level of dependencies. Select a node for
        details. If the deletion is blocked, the paths show potential changes
        only.
      </p>
      {cloud && (
        <>
          <h3>4. Share a structure</h3>
          <p>
            Choose Share on a workspace card. The recipient can use Import
            database to create an independent copy with empty tables.
          </p>
        </>
      )}
    </>
  ),
  About: (
    <>
      <p>
        DeleteLens helps you explore PostgreSQL relationships and check which
        records a change could affect.
      </p>
      <p>
        Compare deletion rules, trace dependencies and review past previews.
        Check any warnings about unsupported behavior before relying on a
        result.
      </p>
    </>
  ),
  Privacy: cloud ? (
    <>
      <h3>Your account</h3>
      <p>
        DeleteLens stores your email address and a salted password hash. Your
        browser uses a session cookie to keep you signed in. Sign out on shared
        devices.
      </p>
      <h3>Workspace data</h3>
      <p>
        Workspaces and preview history are linked to your account. Reports can
        contain record identifiers.
      </p>
      <h3>Sharing</h3>
      <p>
        Anyone signed in with a valid share code can copy the structure,
        including supported literal defaults. Records and history stay private.
        Revoking a code prevents new imports. Existing copies remain available
        to their owners.
      </p>
    </>
  ) : (
    <p>
      This installation runs locally. Preview reports can include record
      identifiers. Keep exported files and backups private, and sign out when
      you finish.
    </p>
  ),
};

function Info({ topic }: { topic: keyof typeof topics }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const guide = topic === "Quick guide";
  return (
    <>
      <button
        className={guide ? "guideLink" : "footerLink"}
        aria-haspopup="dialog"
        aria-label={topic}
        title={topic}
        onClick={() => dialog.current?.showModal()}
      >
        {guide && <BookOpen aria-hidden="true" />}
        <span>{topic}</span>
      </button>
      <dialog className="siteDialog" aria-label={topic} ref={dialog}>
        <div className="line">
          <h2>{topic === "About" ? "About DeleteLens" : topic}</h2>
          <button aria-label="Close" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        {topics[topic]}
      </dialog>
    </>
  );
}

export function SiteHeader({
  home,
  workspace,
  children,
}: {
  home?: () => void;
  workspace?: string;
  children: ReactNode;
}) {
  const logo = (
    <>
      <span>
        <Layers aria-hidden="true" />
      </span>
      <b>DeleteLens</b>
    </>
  );
  return (
    <header className="siteHeader">
      {home ? (
        <button onClick={home} className="brand" aria-label="DeleteLens">
          {logo}
        </button>
      ) : (
        <a href="/" className="brand" aria-label="DeleteLens">
          {logo}
        </a>
      )}
      {home && (
        <nav className="crumbs" aria-label="Workspace navigation">
          {workspace && (
            <>
              <button onClick={home}>Workspaces</button>
              <ChevronRight aria-hidden="true" />
            </>
          )}
          <span
            className="workspaceTitle"
            aria-current="page"
            title={workspace}
          >
            {workspace || "Workspaces"}
          </span>
        </nav>
      )}
      <div className="siteActions">
        <Info topic="Quick guide" />
        {children}
      </div>
    </header>
  );
}

export function SiteFooter({ onImport }: { onImport?: () => void }) {
  return (
    <footer className="siteFooter">
      <small>© {new Date().getFullYear()} DeleteLens</small>
      <nav aria-label="Information">
        <Info topic="About" />
        <Info topic="Privacy" />
      </nav>
      {onImport && (
        <button className="importWorkspace primary" onClick={onImport}>
          <Download />
          Import database
        </button>
      )}
    </footer>
  );
}
