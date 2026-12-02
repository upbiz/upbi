# Demo workspaces

Open **Site administration → Demo workspaces**. Select a demo to edit or choose **New from template** to copy the selected demo. Edit its basics and field values in the form. Use **JSON** for sources, field additions, and the assistant script. Save the draft and preview it privately, then publish it to the public demo picker or create an unlisted share link.

An unlisted link captures the saved revision, works for unpublished demos, and expires after 30 days. Anyone holding a valid link can open the invitation. A signed-in recipient with a verified email can accept it into their own private workspace. Imported records and Skills await review. An admin can revoke a link to prevent future acceptance.

Demo JSON v1 is a standalone document. Export either bundled example from the editor to start.

| Property | Use |
| --- | --- |
| `version` | Format version. Use `1`. |
| `id` | Stable demo identifier. The editor assigns the ID for a new demo. |
| `name`, `category`, `website` | Labels shown in onboarding. Use a fictional `.example` hostname. |
| `sources` | Sources in reveal order. Each entry has a `title` and a sample page `path`, or `null` for a simulated owner import. |
| `fields` | Field placement `id` from the published catalog, sample display `value`, and zero-based `source` index. The catalog supplies field names and graph relationships. |
| `relationships` | Optional named links between populated field IDs. Each entry has `from`, `to`, and `label`. A link appears after both fields are revealed, with collapsed fields represented by their cards. |
| `scenario` | The assistant’s title, prompt and action, selectable `grants`, scripted `results`, and optional `skill` with a missing-input question and a draft. |

A result lists the field IDs it cites in `fields`. Text such as `{{fld_0079}}` displays the current sample value. The assistant shows a result only when the visitor grants all its cited fields. The Skill dry run also requires its cited field.

Published demo content is public. Use fictional values, including for fields labeled private in the simulation. Visiting or previewing a demo runs the scan, review, grant, and assistant interactions entirely in the browser. Those interactions never crawl a site, call an assistant provider, or change a real workspace.
