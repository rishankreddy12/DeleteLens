import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { SiteHeader, SiteFooter } from "./SiteChrome";
import { api, useNotice } from "./model";
import AccountArt from "./AccountArt";

type Session = {
  authenticated: boolean;
  email?: string;
  canSignUp?: boolean;
  readers?: string[];
};

export default function Account({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ["cloud-session"],
    queryFn: () => api<Session>("/session"),
    refetchOnWindowFocus: true,
  });
  const [mode, choose] = useState<"login" | "signup">();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [visible, reveal] = useState(false);
  const [length, count] = useState(0);
  const importing = new URLSearchParams(location.search).get("claim") === "1";
  const signup = mode ? mode === "signup" : importing;
  useEffect(() => {
    const expire = () => {
      client.clear();
      useNotice.getState().show("");
      location.replace("/");
    };
    window.addEventListener("dl-expired", expire);
    const changed = (e: StorageEvent) => {
      if (e.key === "dl-account-change") expire();
    };
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener("dl-expired", expire);
      window.removeEventListener("storage", changed);
    };
  }, [client]);
  useEffect(() => {
    if (data && !data.authenticated)
      client.removeQueries({
        predicate: (q) => q.queryKey[0] !== "cloud-session",
      });
  }, [data, client]);
  if (data?.authenticated && !importing) return children;
  return (
    <div className="app dark accountPage">
      <SiteHeader>
        {data && !data.authenticated && (
          <button
            className="accountSwitch"
            disabled={busy}
            onClick={() => {
              choose(signup ? "login" : "signup");
              count(0);
              reveal(false);
              setMessage("");
              window.scrollTo({ top: 0 });
            }}
          >
            {signup ? "Log in" : "Sign up"}
          </button>
        )}
      </SiteHeader>
      <div className="accountLayout">
        <AccountArt />
        <main>
          {!data ? (
            error ? (
              <>
                <p role="alert">Unable to check your session.</p>
                <button
                  className="primary"
                  aria-busy={isFetching}
                  disabled={isFetching}
                  onClick={() => refetch()}
                >
                  Retry
                </button>
              </>
            ) : (
              <p role="status">Checking session…</p>
            )
          ) : data.authenticated ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const code = String(
                  new FormData(e.currentTarget).get("code"),
                ).trim();
                setBusy(true);
                setMessage("");
                try {
                  await api("/auth/claim", { code });
                  location.replace("/");
                } catch (e) {
                  setMessage(e instanceof Error ? e.message : "Import failed.");
                  setBusy(false);
                }
              }}
            >
              <h1>Import workspaces</h1>
              <p>
                Move the original DeleteLens workspaces and their history to{" "}
                <strong>{data.email}</strong>. This code works once.
              </p>
              <label>
                Import code
                <input
                  type="password"
                  name="code"
                  autoComplete="off"
                  required
                />
              </label>
              {message && (
                <div role="alert" className="warning">
                  {message}
                </div>
              )}
              <button className="primary" disabled={busy} aria-busy={busy}>
                Import workspaces
              </button>
              <a href="/">Go to my workspaces</a>
            </form>
          ) : (
            <form
              key={signup ? "new" : "existing"}
              onSubmit={async (e) => {
                e.preventDefault();
                if (busy) return;
                const form = new FormData(e.currentTarget);
                setMessage("");
                const size = [...String(form.get("password"))].length;
                if (size < 5 || (signup && size > 20)) {
                  setMessage(
                    signup
                      ? "Use 5–20 characters for your password."
                      : "Enter at least 5 characters.",
                  );
                  return;
                }
                if (signup && form.get("password") !== form.get("confirm")) {
                  setMessage("Passwords do not match.");
                  return;
                }
                setBusy(true);
                try {
                  const session = await api<Session>(
                    signup ? "/auth/signup" : "/auth/login",
                    {
                      email: form.get("email"),
                      password: form.get("password"),
                    },
                  );
                  if (!session.authenticated)
                    throw Error("Unable to open your account.");
                  client.setQueryData(["cloud-session"], session);
                  localStorage.setItem(
                    "dl-account-change",
                    crypto.randomUUID(),
                  );
                  choose("login");
                  reveal(false);
                } catch (e) {
                  setMessage(
                    e instanceof Error ? e.message : "Unable to sign in.",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div>
                <h1>
                  {signup ? "Create your account" : "Log in to DeleteLens"}
                </h1>
                <p>
                  {signup
                    ? "Create private workspaces to explore your data and preview changes."
                    : "Enter your email and password to open your workspaces."}
                </p>
              </div>
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  autoComplete="username"
                  maxLength={254}
                  required
                  placeholder="you@example.com"
                />
              </label>
              <label>
                Password
                <span className="passwordField">
                  <input
                    name="password"
                    type={visible ? "text" : "password"}
                    autoComplete={signup ? "new-password" : "current-password"}
                    onChange={(event) =>
                      count([...event.currentTarget.value].length)
                    }
                    aria-describedby={signup ? "passwordHint" : undefined}
                    aria-invalid={signup && length > 20}
                    required
                  />
                  <button
                    aria-label={visible ? "Hide password" : "Show password"}
                    type="button"
                    onClick={() => reveal(!visible)}
                  >
                    {visible ? <EyeOff /> : <Eye />}
                  </button>
                </span>
                {signup && (
                  <small id="passwordHint">
                    Use 5–20 characters.<span>{length} / 20</span>
                  </small>
                )}
              </label>
              {signup && (
                <label>
                  Confirm password
                  <input
                    name="confirm"
                    type="password"
                    required
                    autoComplete="new-password"
                  />
                </label>
              )}
              {message && (
                <div className="warning" role="alert">
                  {message}
                </div>
              )}
              <button className="primary" disabled={busy} aria-busy={busy}>
                {signup ? "Sign up" : "Log in"}
                <ArrowRight />
              </button>
            </form>
          )}
        </main>
      </div>
      <SiteFooter />
    </div>
  );
}
