import { useState } from "react";
import { Trash2, TriangleAlert } from "lucide-react";
import { api, type Workspace } from "./model";

export default function Deletion({
  workspace,
  email,
  pending,
  busy,
  done,
}: {
  workspace?: Workspace;
  email?: string;
  pending: boolean;
  busy: (value: boolean) => void;
  done: () => void;
}) {
  const [confirming, confirm] = useState(false);
  const [value, set] = useState("");
  const [error, notice] = useState("");
  const account = !workspace;
  const target = workspace?.name ?? email;
  const label = account ? "Delete account" : "Delete workspace";
  return (
    <div className="dangerZone">
      <h3>
        <TriangleAlert aria-hidden="true" />
        Danger zone
      </h3>
      <div className="dangerCard">
        <strong>{label}</strong>
        <p>
          {account
            ? "Permanently remove your account, all workspaces, records, saved reports and share codes. All sessions will end."
            : workspace.mode === "CONNECTED"
              ? "Remove this connection and its history. The external database stays unchanged."
              : "Permanently remove this workspace, its tables, records, history and share code."}{" "}
          {account ? "External databases stay unchanged. " : ""}Existing
          imported copies remain. This cannot be undone.
        </p>
        {!confirming ? (
          <button
            className="dangerButton"
            type="button"
            disabled={pending || !target}
            onClick={() => confirm(true)}
          >
            <Trash2 />
            {label}
          </button>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (pending || !target || value !== target) return;
              const password = new FormData(e.currentTarget).get("password");
              notice("");
              busy(true);
              try {
                const result = await api(
                  workspace
                    ? "/workspaces/" + workspace.id + "/delete"
                    : "/auth/delete",
                  { confirmation: value, ...(account ? { password } : {}) },
                );
                if (!result?.deleted)
                  throw Error(
                    "Deletion could not be confirmed. Refresh to check the current state.",
                  );
                done();
              } catch (e) {
                notice(
                  e instanceof Error
                    ? e.message
                    : "Unable to confirm deletion.",
                );
              } finally {
                busy(false);
              }
            }}
          >
            <label>
              Type <b>{target}</b> to confirm
              <input
                autoFocus
                required
                disabled={pending}
                autoComplete="off"
                spellCheck={false}
                value={value}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            {account && (
              <label>
                Current password
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  required
                  disabled={pending}
                />
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="dangerActions">
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  confirm(false);
                  set("");
                  notice("");
                }}
              >
                Cancel
              </button>
              <button
                className="dangerButton"
                disabled={pending || !target || value !== target}
                aria-busy={pending}
              >
                Permanently delete {account ? "account" : "workspace"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
