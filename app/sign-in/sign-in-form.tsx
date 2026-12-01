"use client";
import { useState, type FormEvent } from "react";
type Methods = {
  email: boolean;
  chatgpt: boolean;
  google: boolean;
  microsoft: boolean;
  slack: boolean;
  github: boolean;
};
export function SignInForm({
  methods,
  target,
}: {
  methods: Methods;
  target: string;
}) {
  const [email, setEmail] = useState(""),
    [message, setMessage] = useState(""),
    [pending, setPending] = useState(false);
  async function send(provider: string, event?: FormEvent) {
    event?.preventDefault();
    setPending(true);
    setMessage("");
    try {
      const magic = provider === "email";
      const response = await fetch(
        "/api/auth/sign-in/" + (magic ? "magic-link" : "social"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(
            magic
              ? { email, callbackURL: target }
              : { provider, callbackURL: target },
          ),
        },
      );
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!magic && typeof result.url === "string") {
        window.location.assign(result.url);
        return;
      }
      if (!magic) throw new Error();
      setMessage("Check your inbox for your sign-in link.");
    } catch {
      setMessage(
        "Sign-in could not be completed. Try again or use another sign-in method.",
      );
    } finally {
      setPending(false);
    }
  }
  const names = {
    google: "Google",
    microsoft: "Microsoft",
    slack: "Slack",
    github: "GitHub",
  } as const;
  return (
    <div className="identity-actions">
      {methods.chatgpt && (
        <a
          className="id-button"
          data-oai-siwc-button=""
          href={"/api/auth/siwc/start?returnTo=" + encodeURIComponent(target)}
        >
          Continue with ChatGPT
        </a>
      )}
      {Object.entries(names)
        .filter(([id]) => methods[id as keyof typeof names])
        .map(([id, name]) => (
          <button
            className="id-button"
            key={id}
            disabled={pending}
            onClick={() => send(id)}
          >
            Continue with {name}
          </button>
        ))}
      {methods.email && (
        <form className="id-form" onSubmit={(e) => send("email", e)}>
          <label htmlFor="login-email">Email address</label>
          <input
            type="email"
            autoComplete="email"
            id="login-email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button className="id-button id-primary" disabled={pending}>
            Email a sign-in link
          </button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
