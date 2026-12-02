"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeftIcon, PersonIcon } from "@radix-ui/react-icons";
import type { TeamState } from "@/server/teams";
import { websiteRoleLabel } from "@/server/website/types";

export function WorkspaceTeam({
  brain,
  initial,
}: {
  brain: string;
  initial: TeamState;
}) {
  const [team, setTeam] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  async function change(body: Record<string, unknown>, notice: string) {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    setError("");
    setInviteLink("");
    try {
      const response = await fetch(
        "/workspace/" + encodeURIComponent(brain) + "/team/members",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          data.error?.message || "The team could not be updated.",
        );
      setTeam(data.state);
      setInviteLink(data.result?.link ?? "");
      setMessage(notice);
      setRemoving(null);
      return true;
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "The team could not be updated.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const delivery = data.get("delivery");
    if (
      await change(
        {
          action: "invite",
          email: data.get("email"),
          role: data.get("role"),
          delivery,
        },
        delivery === "link"
          ? "Invitation link created."
          : "Invitation email sent.",
      )
    )
      form.reset();
  }
  return (
    <main className="settings-index">
      <div className="settings-titlebar">
        <h1>Workspace team</h1>
        <a className="set-button compact" href="/workspace">
          <ArrowLeftIcon /> Workspaces
        </a>
      </div>
      <section className="set-section" aria-label="Invite someone">
        <form className="set-form" onSubmit={invite}>
          <h2>Invite someone</h2>
          <label>
            Email address
            <input
              type="email"
              name="email"
              required
              maxLength={254}
              placeholder="name@company.com"
            />
          </label>
          <div className="set-form-pair">
            <label>
              Role
              <select name="role" defaultValue="viewer">
                <option value="viewer">Viewer · read approved facts</option>
                <option value="editor">Editor · suggest changes</option>
              </select>
            </label>
            <label>
              Delivery
              <select name="delivery" defaultValue="email">
                <option value="email">Send an email</option>
                <option value="link">Create a link</option>
              </select>
            </label>
          </div>
          <button disabled={busy} className="set-button primary">
            <PersonIcon /> Invite to workspace
          </button>
        </form>
      </section>
      {error && (
        <p className="set-callout" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="set-callout" role="status">
          {message}
        </p>
      )}
      {inviteLink && (
        <div className="set-section set-form">
          <label>
            Invitation link
            <input
              readOnly
              value={inviteLink}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <small>
            Share this link with the invited person. It expires in seven days
            and requires their verified email.
          </small>
          <button
            type="button"
            className="set-button compact"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(inviteLink);
                setMessage("Link copied.");
              } catch {
                setMessage("Select the invitation link and copy it.");
              }
            }}
          >
            Copy link
          </button>
        </div>
      )}
      <section className="set-section" aria-label="Members">
        <div className="set-section-head">
          <h2>Members</h2>
          <span>{team.members.length}</span>
        </div>
        <div className="set-list">
          {team.members.map((member) => (
            <article className="set-row" key={member.id}>
              <div className="set-row-title">
                <strong>{member.email}</strong>
                {member.role === "owner" && <small>Owner</small>}
              </div>
              {member.role !== "owner" &&
                (removing === member.id ? (
                  <div className="set-actions">
                    <button
                      type="button"
                      className="set-button compact"
                      disabled={busy}
                      onClick={() =>
                        void change(
                          { action: "remove", id: member.id },
                          "Member removed.",
                        )
                      }
                    >
                      Confirm removal
                    </button>
                    <button
                      type="button"
                      className="set-button compact"
                      disabled={busy}
                      onClick={() => setRemoving(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="set-actions">
                    <select
                      aria-label={"Role for " + member.email}
                      value={member.role}
                      disabled={busy}
                      onChange={(e) =>
                        void change(
                          {
                            action: "role",
                            id: member.id,
                            role: e.target.value,
                          },
                          "Role updated.",
                        )
                      }
                    >
                      <option value="viewer">Viewer</option>
                      <option value="editor">Editor</option>
                    </select>
                    <button
                      type="button"
                      className="set-button compact"
                      disabled={busy}
                      onClick={() => setRemoving(member.id)}
                    >
                      Remove
                    </button>
                  </div>
                ))}
            </article>
          ))}
        </div>
      </section>
      <section className="set-section" aria-label="Pending invitations">
        <div className="set-section-head">
          <h2>Pending invitations</h2>
          <span>{team.invitations.length}</span>
        </div>
        {team.invitations.length > 0 ? (
          <div className="set-list">
            {team.invitations.map((invite) => (
              <article key={invite.id} className="set-row">
                <div className="set-row-title">
                  <strong>{invite.email}</strong>
                  <small>
                    {websiteRoleLabel[invite.role]} · Expires{" "}
                    {invite.expiresAt.slice(0, 10)} UTC
                  </small>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  className="set-button compact"
                  onClick={() =>
                    void change(
                      { action: "cancel", id: invite.id },
                      "Invitation cancelled.",
                    )
                  }
                >
                  Cancel invitation
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p className="set-empty">No pending invitations.</p>
        )}
      </section>
    </main>
  );
}
