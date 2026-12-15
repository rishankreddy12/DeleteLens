import { useEffect, useState, type ReactNode } from "react";
import {
  BookOpen,
  ChevronRight,
  Layers,
  Download,
  ArrowUpRight,
  ArrowLeft,
  Database,
  Network,
  History,
  ScanEye,
  Maximize2,
  Table2,
  Settings,
  Share2,
  SquareTerminal,
  LockKeyhole,
  KeyRound,
  Trash2,
  FileJson,
  ShieldCheck,
  CircleHelp,
  GitBranch,
  UserRound,
} from "lucide-react";
import { cloud } from "./model";

const trails = [
  "M-50 220 H176 Q204 220 204 248 V350 Q204 378 232 378 H510",
  "M-50 610 H320 Q348 610 348 638 V742 Q348 770 376 770 H760",
  "M1490 166 H1170 Q1142 166 1142 194 V300 Q1142 328 1114 328 H920",
  "M1490 678 H1300 Q1272 678 1272 650 V528 Q1272 500 1244 500 H890",
];
function AmbientBackground() {
  return (
    <div className="ambientBackground" aria-hidden="true">
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        {trails.map((path, index) => (
          <g key={path}>
            <path d={path} stroke="currentColor" strokeOpacity=".32" />
            <path
              className="ambientPulse"
              d={path}
              pathLength="100"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray="4 96"
              style={{ animationDelay: -index * 3 + "s" }}
            />
          </g>
        ))}
        {[
          [176, 220],
          [204, 350],
          [348, 638],
          [376, 770],
          [1170, 166],
          [1142, 300],
          [1272, 650],
          [1244, 500],
        ].map(([x, y]) => (
          <circle
            key={x}
            cx={x}
            cy={y}
            r="4"
            fill="currentColor"
            fillOpacity=".65"
          />
        ))}
      </svg>
    </div>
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
      <img src="/assets/deletelens.svg" width="36" height="36" alt="" />
      <b>DeleteLens</b>
    </>
  );
  return (
    <>
      <AmbientBackground />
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
          <a
            className="guideLink"
            href="#/how-to-use"
            title="How to use"
            aria-label="How to use"
          >
            <BookOpen aria-hidden="true" />
            <span>How to use</span>
          </a>
          {children}
        </div>
      </header>
    </>
  );
}

export function SiteFooter({ onImport }: { onImport?: () => void }) {
  return (
    <footer role="contentinfo" className="siteFooter">
      <small>© {new Date().getFullYear()} DeleteLens</small>
      <nav aria-label="Information">
        <a className="footerLink" href="#/about">
          About
        </a>
        <a className="footerLink" href="#/privacy">
          Privacy
        </a>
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

const home = "workspaces";
type Card = [typeof Layers, string, string, string, string, string];
const guide: Card[] = [
  ...(cloud
    ? [
        [
          Database,
          "Try the sample database",
          "Guest mode → Campus Impact Lab",
          "Choose Open test database. Select Maya in students to preview cascades or Leo to see a blocked deletion. You can add test records, compare rules and review history here. Sign in to create private workspaces and use SQL.",
          "Workspaces",
          "workspaces",
        ] as Card,
      ]
    : []),
  [
    Database,
    "New workspace",
    "Workspaces → New workspace",
    cloud
      ? "Choose a name and SQL mode. PostgreSQL is the default. Native SQLite uses a private file and native MySQL requires a configured server. Older compatibility workspaces still use PostgreSQL."
      : "Choose a name and create a PostgreSQL workspace or connect a read-only source.",
    "Create a workspace",
    "new",
  ],
  [
    Table2,
    "Tables and records",
    "Sidebar → Create table",
    "In Records, use Add records to enter rows. Open Edit structure to change columns with the form or choose Use SQL to review one ALTER TABLE or DROP TABLE statement before applying it. Add relationship links a child column to its parent.",
    "Open Records",
    "records",
  ],
  [
    Network,
    "Explore the schema",
    "Workspace → Schema",
    "See which tables depend on each other. Use Sync schema in the sidebar after a structure change to refresh the diagram.",
    "Open Schema",
    "schema",
  ],
  [
    ScanEye,
    "Preview a deletion",
    "Records → Preview deletion",
    "Select rows by their checkboxes. The preview follows foreign keys without changing records. A blocking rule means the deletion cannot commit.",
    "Choose records",
    "records",
  ],
  [
    GitBranch,
    "Read the impact graph",
    "Impact → Dependency paths",
    "Red arrows show effects one level at a time. Select a node for details. Open What-if comparison to test different rules without changing the schema.",
    "Open Impact",
    "impact",
  ],
  [
    Maximize2,
    "Inspect a large graph",
    "Impact → Full screen",
    "Expand the dependency diagram to follow longer paths. Switch to Group by table for a summary, or filter by action or table. Press Escape to leave full screen.",
    "View impact",
    "impact",
  ],
  ...(cloud
    ? ([
        [
          SquareTerminal,
          "SQL editor",
          "Sidebar → SQL editor",
          "In an editable workspace, run supported CREATE, INSERT and SELECT statements. Preview one UPDATE, DELETE or TRUNCATE at a time. For SQLite mode, use DELETE FROM without a WHERE clause to preview clearing a table. Successful CREATE and INSERT statements change the workspace.",
          "Open SQL editor",
          "sql",
        ],
      ] as Card[])
    : []),
  [
    History,
    "Review previous results",
    "Workspace → History",
    "Open a saved preview to inspect its snapshot. Run a new preview if the data has changed. Use JSON in the report to download a copy.",
    "Open History",
    "history",
  ],
  ...(cloud
    ? ([
        [
          Share2,
          "Share a structure",
          "Workspaces → Share",
          "Choose Share on a workspace card and generate a code. Anyone signed in with the code can import the structure for 24 hours. Revoke the code to stop new imports.",
          "Find a workspace",
          home,
        ],
        [
          Download,
          "Import a database",
          "Workspaces → Bottom right",
          "Choose Import database, paste the code and name your copy. Its tables start empty. Changes to your copy stay separate from the original.",
          "Import database",
          "import",
        ],
      ] as Card[])
    : []),
  [
    Settings,
    "Workspace settings",
    "Sidebar → Settings",
    "Rename the open workspace and review preview limits." +
      (cloud
        ? " To remove it, open Danger zone and confirm the workspace name."
        : ""),
    "Open workspace settings",
    "workspace-settings",
  ],
  ...(cloud
    ? ([
        [
          UserRound,
          "Account settings",
          "Header → Account settings",
          "Use the person icon to check your signed-in email or permanently delete your account and all its workspaces. Use Sign out to end only this session.",
          "Account settings",
          "settings",
        ],
      ] as Card[])
    : []),
];
const about: Card[] = [
  [
    Network,
    "See the connections",
    "Schema",
    "DeleteLens maps relational database foreign keys so you can see how records in one table relate to another. Start by exploring a workspace’s schema.",
    "Explore workspaces",
    home,
  ],
  [
    GitBranch,
    "Follow a change",
    "Impact",
    "Deleting a student could remove enrollments, update advising notes or be blocked by an outstanding loan. The graph shows how each rule affects that outcome.",
    "Learn how to preview",
    "how-to-use",
  ],
  [
    CircleHelp,
    "Know the limits",
    "Preview scope",
    "Results use a snapshot and supported foreign key rules. Triggers, later edits and unsupported behavior can change the outcome. Review warnings before acting on a preview.",
    "Read the guide",
    "how-to-use",
  ],
  [
    ShieldCheck,
    "Control access",
    "Privacy",
    "Review the data used in reports, what stays private and how to manage access to your workspace structures.",
    "Read about privacy",
    "privacy",
  ],
];
const privacy: Card[] = cloud
  ? [
      [
        ShieldCheck,
        "Guest mode",
        "Stored in your browser",
        "Guest records and your latest 12 previews or saved scenarios stay in local storage on this browser. Anyone using the same browser profile can view them. Use fictional data and choose Reset sample to clear your changes. Signing in leaves this data on your device.",
        "Workspaces",
        "workspaces",
      ],
      [
        KeyRound,
        "Sign-in and sessions",
        "Account data",
        "DeleteLens stores your email and a salted scrypt password hash. A secure, HTTP-only cookie keeps you signed in for up to 12 hours. Sign out on shared devices. Temporary request limits use hashed network and account identifiers.",
        "Account settings",
        "settings",
      ],
      [
        ShieldCheck,
        "Email verification",
        "Sign up or Forgot password?",
        "Google processes your email address and one-time code through Gmail to deliver verification messages. DeleteLens stores a keyed digest of the code. Codes expire after ten minutes. Resetting your password signs you out on every device.",
        "How to use",
        "how-to-use",
      ],
      [
        Database,
        "Workspace data",
        "Database engines",
        "Native SQLite files use private object storage. Native MySQL tables use a MySQL server. PostgreSQL holds accounts, schema metadata, saved reports, PostgreSQL tables and older compatibility workspaces. Configured external sources are read-only. Preview reports can include record identifiers and affected values.",
        "View workspaces",
        home,
      ],
      [
        Share2,
        "Share codes",
        "24-hour access",
        "Anyone signed in with a valid code can import table and column names, relationships and supported defaults. Review defaults for sensitive values. Rows and reports stay private. Revoking a code leaves existing copies intact.",
        "Manage sharing",
        home,
      ],
      [
        FileJson,
        "Downloads and preferences",
        "On your device",
        "Exported JSON may contain identifiers. Keep these files private. This browser stores your theme preference and a random signal that updates other tabs when your account changes.",
        "How to use",
        "how-to-use",
      ],
      [
        Trash2,
        "Delete a workspace",
        "Workspace settings → Danger zone",
        "Removing a workspace deletes its stored data, history and share code. It leaves the external source and other users’ imported copies intact.",
        "Workspace settings",
        "workspace-settings",
      ],
      [
        LockKeyhole,
        "Delete your account",
        "Account settings → Danger zone",
        "Deletion removes your login, ends all sessions and deletes your workspaces from the active database. Previously exported files and imported copies remain. Provider backups may persist until they expire.",
        "Account settings",
        "settings",
      ],
    ]
  : [
      [
        LockKeyhole,
        "Local access",
        "Windows installation",
        "The local installation uses the owner login. Sign out after use and keep database backups private.",
        "Workspaces",
        home,
      ],
      [
        FileJson,
        "Preview reports",
        "Local data",
        "Reports can include record identifiers. Store exported files securely and lock connections when finished.",
        "How to use",
        "how-to-use",
      ],
    ];

const pages = {
  about: [
    "About DeleteLens",
    "Explore relational database dependencies and see what a change could affect before you make it.",
    about,
  ],
  privacy: [
    "Privacy",
    "Understand what DeleteLens stores, what you can share and how to manage your data.",
    privacy,
  ],
  "how-to-use": [
    "How to use",
    "Each card shows where to find a tool and how to use it. Sign in to follow a link to your workspace.",
    guide,
  ],
} as const;

export function useDestination() {
  const [route, change] = useState(() => location.hash.slice(2));
  useEffect(() => {
    const sync = () => change(location.hash.slice(2));
    window.addEventListener("hashchange", sync);
    sync();
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return route;
}

export function Information({ children }: { children: ReactNode }) {
  const route = useDestination();
  const page = Object.hasOwn(pages, route)
    ? pages[route as keyof typeof pages]
    : null;
  useEffect(() => {
    if (!page) return;
    const old = document.title;
    document.title = page[0] + " · DeleteLens";
    document
      .querySelector<HTMLElement>(".infoBody h1")
      ?.focus({ preventScroll: true });
    return () => {
      document.title = old;
    };
  }, [page]);
  return (
    <>
      <div hidden={!!page}>{children}</div>
      {page && (
        <div
          key={route}
          className={
            localStorage.theme === "light"
              ? "app infoPage"
              : "app dark infoPage"
          }
        >
          <SiteHeader>
            <a className="backHome" href="#">
              <ArrowLeft />
              Back to app
            </a>
          </SiteHeader>
          <div className="scrollPage">
            <main className="infoBody">
              <div className="infoWrap">
                <nav aria-label="Learn about DeleteLens">
                  {Object.entries(pages).map(([id, [title]]) => (
                    <a
                      key={id}
                      href={"#/" + id}
                      aria-current={route === id ? "page" : undefined}
                    >
                      {id === "about" ? "About" : title}
                    </a>
                  ))}
                </nav>
                <h1 tabIndex={-1}>{page[0]}</h1>
                <p>{page[1]}</p>
                <div className="infoGrid">
                  {page[2].map(([Icon, title, where, body, label, target]) => (
                    <article key={title}>
                      <div className="infoIcon">
                        <Icon aria-hidden="true" />
                      </div>
                      <h2>{title}</h2>
                      <small>{where}</small>
                      <p>{body}</p>
                      <a href={"#/" + target}>
                        {label}
                        <ArrowUpRight aria-hidden="true" />
                      </a>
                    </article>
                  ))}
                </div>
              </div>
            </main>
            <SiteFooter />
          </div>
        </div>
      )}
    </>
  );
}
