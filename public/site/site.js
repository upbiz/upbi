import { createGraph } from "./graph.js";

document.documentElement.classList.add("js");
const toggle = document.querySelector(".nav-toggle");
const nav = document.querySelector("#site-nav");
function setNavigation(open) {
  nav.classList.toggle("open", open);
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute(
    "aria-label",
    open ? "Close navigation" : "Open navigation",
  );
}
toggle.addEventListener("click", () =>
  setNavigation(!nav.classList.contains("open")),
);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && nav.classList.contains("open")) {
    setNavigation(false);
    toggle.focus();
  }
});
document.addEventListener("click", (event) => {
  if (!nav.contains(event.target) && !toggle.contains(event.target))
    setNavigation(false);
});

const frame = document.querySelector("[data-graph]");
const graph = frame ? createGraph(frame) : null;

function setupTabs() {
  const section = document.querySelector("[data-response]");
  if (!section) return;
  const tabs = Array.from(section.querySelectorAll("[data-response-tab]"));
  const answers = {
    support: [
      "Yes. 10 guests meet the Market Kitchen minimum. For pickup before 8 a.m. at Market Kitchen, use the Oak Street entrance.",
      "Grant includes the pickup instruction",
    ],
    promotions: [
      "Include this order in the promotion. Use the approved wording “Bring the coffee bar to your team breakfast.”",
      "Grant includes the audience and approved copy",
    ],
  };
  function select(tab, focus) {
    tabs.forEach((item) => {
      item.setAttribute("aria-selected", String(item === tab));
      item.tabIndex = item === tab ? 0 : -1;
    });
    const [answer, scope] = answers[tab.dataset.responseTab];
    section
      .querySelector("#sample-response")
      .setAttribute("aria-labelledby", tab.id);
    section.querySelector("[data-response-answer]").textContent = answer;
    section.querySelector("[data-response-scope]").textContent = scope;
    if (focus) tab.focus();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(tab, false));
    tab.addEventListener("keydown", (event) => {
      let next;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft")
        next = 1 - index;
      if (event.key === "Home") next = 0;
      if (event.key === "End") next = 1;
      if (next === undefined) return;
      event.preventDefault();
      select(tabs[next], true);
    });
  });
  select(tabs[0], false);
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* Try a local selection. */
    }
  }
  const field = document.createElement("textarea");
  field.className = "vhidden";
  field.value = text;
  document.body.append(field);
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  return copied;
}

function setupGuide() {
  for (const box of document.querySelectorAll(".code-box")) {
    const button = box.querySelector("[data-copy]");
    let resetMessage;
    button.addEventListener("click", async () => {
      const ok = await copyText(box.querySelector("code").textContent);
      button.focus();
      button.querySelector("span").textContent = ok ? "Copied" : "Copy";
      box.querySelector("[data-copy-note]").textContent = ok
        ? "Copied to clipboard."
        : "Select the code and copy it.";
      window.clearTimeout(resetMessage);
      resetMessage = window.setTimeout(() => {
        button.querySelector("span").textContent = "Copy";
      }, 1750);
    });
  }
  const headings = Array.from(
    document.querySelectorAll(".docs-content section[id]"),
  );
  if (!headings.length) return;
  const links = Array.from(document.querySelectorAll(".docs-nav nav a"));
  function update() {
    let current = headings[0].id;
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top < 145) current = heading.id;
    }
    links.forEach((link) => {
      const active = link.hash === "#" + current;
      link.classList.toggle("current", active);
      if (active) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  }
  window.addEventListener("scroll", update, { passive: true });
  update();
}

function setupDemo() {
  const location = document.querySelector("#order-location");
  if (!location) return;
  const guests = document.querySelector("#order-guests");
  const time = document.querySelector("#order-time");
  const approve = document.querySelector("#approve-change");
  const revoke = document.querySelector("#revoke-grant");
  const evidenceToggle = document.querySelector("#show-evidence");
  const evidence = document.querySelector("#evidence");
  const status = document.querySelector("#demo-status");
  const promotion = document.querySelector('[data-client="promotions"]');
  const support = document.querySelector('[data-client="support"]');
  let approved = false;
  let revoked = false;

  function display(card, state, answer, linked) {
    const badge = card.querySelector("[data-client-status]");
    badge.dataset.state = state;
    badge.textContent = state.charAt(0).toUpperCase() + state.slice(1);
    card.querySelector("[data-client-answer]").textContent = answer;
    card.querySelector("[data-client-extra]").textContent = linked;
  }

  function refresh() {
    const count = guests.valueAsNumber;
    const minimum = approved ? 10 : 12;
    let verdict = "unknown";
    if (location.value && Number.isSafeInteger(count) && count > 0) {
      verdict =
        location.value === "market" && count >= minimum
          ? "eligible"
          : "ineligible";
    }
    let promotionAnswer = "Eligibility cannot be determined for this order.";
    let supportAnswer = promotionAnswer;
    if (verdict === "ineligible") {
      promotionAnswer = "Exclude this order from the promotion.";
      supportAnswer =
        location.value === "kiosk"
          ? "This offering is excluded at Station Kiosk."
          : "The minimum at Market Kitchen is " + minimum + " guests.";
    } else if (verdict === "eligible") {
      promotionAnswer = "Include this order in the promotion.";
      supportAnswer =
        "Yes. " + count + " guests meet the Market Kitchen minimum.";
    }
    if (revoked)
      display(
        promotion,
        "revoked",
        "401 · Access revoked. Promotions cannot read this workspace.",
        "No active grant",
      );
    else display(promotion, verdict, promotionAnswer, "0 pickup entries");
    display(support, verdict, supportAnswer, "1 pickup entry");
    const pickup = support.querySelector("[data-client-pickup]");
    pickup.hidden =
      verdict !== "eligible" ||
      location.value !== "market" ||
      (time.value !== "" && time.value >= "08:00");
    pickup.textContent = !time.value
      ? "Pickup time is unconfirmed. “For pickup before 8 a.m. at Market Kitchen, use the Oak Street entrance.”"
      : "For pickup before 8 a.m. at Market Kitchen, use the Oak Street entrance.";
    const reviewState = document.querySelector("[data-review-state]");
    reviewState.textContent = approved ? "Approved" : "Pending";
    reviewState.classList.toggle("approved", approved);
    document.querySelector("[data-share-list]").textContent = revoked
      ? "Support"
      : "Promotions, Support";
    approve.disabled = approved;
    approve.lastChild.textContent = approved
      ? "Change approved"
      : "Approve change";
    revoke.disabled = revoked;
    revoke.lastChild.textContent = revoked ? "Grant revoked" : "Revoke grant";
    document.querySelector("[data-next-label]").textContent = approved
      ? "Approved"
      : "Proposed";
    document.querySelector(".diff > div:first-child > span").textContent =
      approved ? "Previous" : "Current";
    graph.update({ approved, revoked });
  }
  for (const input of [location, guests, time]) {
    input.addEventListener("input", refresh);
    input.addEventListener("change", refresh);
  }
  approve.addEventListener("click", () => {
    approved = true;
    refresh();
    status.textContent =
      "Revision 2 approved. Apps with active grants now read the 10-guest minimum.";
  });
  revoke.addEventListener("click", () => {
    revoked = true;
    refresh();
    status.textContent =
      "Promotions access was revoked. Support keeps its own grant.";
  });
  document.querySelector("#refresh-clients").addEventListener("click", () => {
    refresh();
    status.textContent = revoked
      ? "Refreshed both apps. Promotions returned 401. Support returned 200."
      : "Refreshed both apps from approved revision " +
        (approved ? 2 : 1) +
        ".";
  });
  evidenceToggle.addEventListener("click", () => {
    evidence.hidden = !evidence.hidden;
    evidenceToggle.setAttribute("aria-expanded", String(!evidence.hidden));
  });
  document.querySelector("#reset-demo").addEventListener("click", () => {
    approved = false;
    revoked = false;
    location.value = "market";
    guests.value = "10";
    time.value = "07:45";
    evidence.hidden = true;
    evidenceToggle.setAttribute("aria-expanded", "false");
    graph.reset();
    refresh();
    status.textContent =
      "Demo reset to the original 10-person Market Kitchen order.";
  });
  refresh();
}

setupTabs();
setupGuide();
setupDemo();
