import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { SiteHeader, SiteFooter } from "./SiteChrome";
import { api, useNotice } from "./model";
import AccountArt from "./AccountArt";
import { LoadFailure } from "./Recovery";

type Session = {
  authenticated: boolean;
  email?: string;
  canSignUp?: boolean;
  readers?: string[];
};

export default function Account({
  children,
  guest,
}: {
  children: ReactNode;
  guest: ReactNode;
}) {
  const client = useQueryClient();
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ["cloud-session"],
    queryFn: () => api<Session>("/session"),
    refetchOnWindowFocus: true,
  });
  const [mode, choose] = useState<"login" | "signup" | "reset">();
  const [recipient, sentTo] = useState("");
  const [success, notify] = useState("");
  const [cooldown, remaining] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [visible, reveal] = useState(false);
  const [length, count] = useState(0);
  const params = new URLSearchParams(location.search);
  const importing = params.get("claim") === "1";
  const signup = mode
    ? mode === "signup"
    : importing || params.get("auth") === "signup";
  const reset = mode === "reset";
  const needsCode = signup || reset;
  function switchMode(next: "login" | "signup" | "reset") {
    choose(next);
    sentTo("");
    count(0);
    reveal(false);
    setMessage("");
    notify("");
    remaining(0);
    window.scrollTo({ top: 0 });
  }
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => remaining(cooldown - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function requestCode(email: string) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    notify("");
    try {
      await api("/auth/code", { email, purpose: reset ? "reset" : "signup" });
      sentTo(email);
      remaining(60);
      notify(
        reset
          ? "If an account exists for this address, look for a six-digit reset code."
          : "Check your inbox for a six-digit code. Already registered? Log in instead.",
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Unable to send a code.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    const expire = () => {
      client.clear();
      useNotice.getState().show("");
      location.replace("/?auth=login");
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
        predicate: (q) =>
          q.queryKey[0] !== "cloud-session" &&
          !String(q.queryKey[0]).startsWith("/guest/"),
      });
  }, [data, client]);
  if (data?.authenticated && !importing) return children;
  if (!data && !error)
    return (
      <div className="app dark">
        <SiteHeader>{null}</SiteHeader>
        <main className="home" role="status">
          Loading DeleteLens…
        </main>
      </div>
    );
  if (
    data &&
    !data.authenticated &&
    !importing &&
    !params.has("auth") &&
    (location.pathname === "/" || params.get("guest") === "1")
  )
    return guest;
  return (
    <div className="app dark accountPage">
      <SiteHeader>
        {data && !data.authenticated && (
          <button onClick={() => location.assign("/")}>Try as guest</button>
        )}
        {data && !data.authenticated && (
          <button
            className="accountSwitch"
            disabled={busy}
            onClick={() => switchMode(needsCode ? "login" : "signup")}
          >
            {needsCode ? "Log in" : "Sign up"}
          </button>
        )}
      </SiteHeader>
      <div className="accountLayout">
        <AccountArt />
        <main>
          {!data ? (
            error ? (
              <LoadFailure
                subject="your session"
                error={error}
                busy={isFetching}
                retry={refetch}
              />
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
              key={(reset ? "reset" : signup ? "new" : "existing") + recipient}
              onSubmit={async (e) => {
                e.preventDefault();
                if (busy) return;
                const form = new FormData(e.currentTarget);
                setMessage("");
                if (needsCode && !recipient) {
                  await requestCode(String(form.get("email")).trim());
                  return;
                }
                const size = [...String(form.get("password"))].length;
                if (size < 5 || (needsCode && size > 20)) {
                  setMessage(
                    needsCode
                      ? "Use 5–20 characters for your password."
                      : "Enter at least 5 characters.",
                  );
                  return;
                }
                if (needsCode && form.get("password") !== form.get("confirm")) {
                  setMessage("Passwords do not match.");
                  return;
                }
                setBusy(true);
                try {
                  if (reset) {
                    await api("/auth/reset", {
                      email: recipient,
                      code: form.get("code"),
                      password: form.get("password"),
                    });
                    switchMode("login");
                    notify("Password reset. Log in with your new password.");
                    return;
                  }
                  const session = await api<Session>(
                    signup ? "/auth/signup" : "/auth/login",
                    {
                      email: recipient || form.get("email"),
                      code: form.get("code"),
                      password: form.get("password"),
                    },
                  );
                  if (!session.authenticated)
                    throw Error("Unable to open your account.");
                  if (params.has("auth") && !importing)
                    history.replaceState(null, "", "/");
                  client.setQueryData(["cloud-session"], session);
                  localStorage.setItem(
                    "dl-account-change",
                    crypto.randomUUID(),
                  );
                  switchMode("login");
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
                  {recipient
                    ? reset
                      ? "Set a new password"
                      : "Verify your email"
                    : reset
                      ? "Reset your password"
                      : signup
                        ? "Create your account"
                        : "Log in to DeleteLens"}
                </h1>
                <p>
                  {recipient ? (
                    <>
                      Codes expire in 10 minutes. Use the latest code for{" "}
                      <strong>{recipient}</strong>.
                    </>
                  ) : needsCode ? (
                    "Enter your email to request a one-time code."
                  ) : (
                    "Enter your email and password to open your workspaces."
                  )}
                </p>
              </div>
              {success && (
                <div role="status" className="codeNotice">
                  {success}
                </div>
              )}
              {!recipient ? (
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
              ) : (
                <>
                  <label>
                    Verification code
                    <input
                      name="code"
                      autoFocus
                      autoComplete="one-time-code"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                      placeholder="6 digits"
                    />
                  </label>
                  <div className="codeTools">
                    <button
                      type="button"
                      disabled={busy || cooldown > 0}
                      onClick={() => requestCode(recipient)}
                    >
                      {cooldown ? "Resend in " + cooldown + "s" : "Resend code"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => switchMode(reset ? "reset" : "signup")}
                    >
                      Change email
                    </button>
                  </div>
                </>
              )}
              {(!needsCode || recipient) && (
                <>
                  <label>
                    {reset ? "New password" : "Password"}
                    <span className="passwordField">
                      <input
                        name="password"
                        type={visible ? "text" : "password"}
                        autoComplete={
                          needsCode ? "new-password" : "current-password"
                        }
                        onChange={(event) =>
                          count([...event.currentTarget.value].length)
                        }
                        aria-describedby={
                          needsCode ? "passwordHint" : undefined
                        }
                        aria-invalid={needsCode && length > 20}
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
                    {needsCode && (
                      <small id="passwordHint">
                        Use 5–20 characters.<span>{length} / 20</span>
                      </small>
                    )}
                  </label>
                  {needsCode && (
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
                </>
              )}
              {!needsCode && (
                <button
                  type="button"
                  disabled={busy}
                  className="forgotLink"
                  onClick={() => switchMode("reset")}
                >
                  Forgot password?
                </button>
              )}
              {message && (
                <div className="warning" role="alert">
                  {message}
                </div>
              )}
              <button className="primary" disabled={busy} aria-busy={busy}>
                {needsCode && !recipient
                  ? "Send code"
                  : reset
                    ? "Reset password"
                    : signup
                      ? "Sign up"
                      : "Log in"}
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
