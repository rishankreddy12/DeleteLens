import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Download, Share2, TriangleAlert } from "lucide-react";
import { api, displayDate, type Workspace } from "./model";
import { Modal } from "./Editors";

type Share = { code?: string; expires: string | null };
export default function Sharing({
  target,
  close,
  imported,
}: {
  target: Workspace | "import";
  close: () => void;
  imported: (workspace: Workspace) => void;
}) {
  const workspace = target === "import" ? null : target;
  const url = "/workspaces/" + workspace?.id + "/share";
  const status = useQuery({
    queryKey: [url],
    queryFn: () => api<Share>(url),
    enabled: !!workspace,
    gcTime: 0,
  });
  const [share, setShare] = useState<Share>();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [copied, copy] = useState(false);
  const expires = (share ?? status.data)?.expires;
  async function submit(action: string, form?: FormData) {
    if (pending) return;
    setPending(action);
    setError("");
    copy(false);
    try {
      if (action === "import") {
        imported(
          await api<Workspace>("/workspaces/import", {
            code: form?.get("code"),
            name: form?.get("name"),
          }),
        );
      } else setShare(await api<Share>(url, { action }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Try again.");
    } finally {
      setPending("");
    }
  }
  return (
    <Modal
      title={workspace ? "Share structure" : "Import database"}
      pending={!!pending}
      close={close}
    >
      {workspace ? (
        <div className="sharing">
          <h3>{workspace.name}</h3>
          <div className="warning shareWarning">
            <TriangleAlert aria-hidden="true" />
            <div>
              Anyone with a DeleteLens account and this code can copy the
              database structure. Only share it with people you trust.
            </div>
          </div>
          <p>
            The copy includes table and column names, types, keys, relationships
            {workspace.mode === "SANDBOX" ? " and literal defaults" : ""}.
            Records, credentials and history stay private.
          </p>
          <p>
            Codes expire after 24 hours. Revoking a code stops new imports.
            Existing copies stay independent.
          </p>
          {status.isLoading ? (
            <p role="status">Checking share status…</p>
          ) : status.isError ? (
            <button onClick={() => status.refetch()}>Retry share status</button>
          ) : (
            <>
              {expires && (
                <p>
                  Active until {displayDate(expires, true)}. Generating a new
                  code replaces this one.
                </p>
              )}
              {share?.code && (
                <div>
                  <label htmlFor="generatedCode">Share code</label>
                  <div className="shareCode">
                    <input
                      id="generatedCode"
                      readOnly
                      autoFocus
                      onFocus={(e) => e.target.select()}
                      value={share.code}
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(share.code!);
                          copy(true);
                          setError("");
                        } catch {
                          setError("Select the code and copy it manually.");
                        }
                      }}
                    >
                      {copied ? <Check /> : <Copy />}
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <small>Copy the code before closing this window.</small>
                </div>
              )}
              <div className="line">
                {expires && (
                  <button
                    disabled={!!pending}
                    aria-busy={pending === "revoke"}
                    onClick={() => submit("revoke")}
                  >
                    Revoke code
                  </button>
                )}
                <button
                  className="primary"
                  disabled={!!pending}
                  aria-busy={pending === "generate"}
                  onClick={() => submit("generate")}
                >
                  <Share2 />
                  {expires ? "Replace code" : "Generate code"}
                </button>
              </div>
              {share && !expires && <p role="status">Code revoked.</p>}
            </>
          )}
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit("import", new FormData(e.currentTarget));
          }}
        >
          <p>
            Enter a code from another user to create a private workspace with
            their tables and relationships. The tables start empty.
          </p>
          <label>
            Share code
            <input
              name="code"
              autoFocus
              autoComplete="off"
              required
              placeholder="Paste the share code"
            />
          </label>
          <label>
            Workspace name (optional)
            <input
              name="name"
              maxLength={100}
              placeholder="Use the shared name"
            />
          </label>
          <button
            className="primary"
            disabled={!!pending}
            aria-busy={!!pending}
          >
            <Download />
            Import database
          </button>
        </form>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
