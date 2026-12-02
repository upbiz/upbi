"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityLogIcon,
  ArrowRightIcon,
  ArrowTopRightIcon,
  BlendingModeIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Component1Icon,
  Cross2Icon,
  DesktopIcon,
  FileTextIcon,
  GlobeIcon,
  HamburgerMenuIcon,
  LayersIcon,
  MagnifyingGlassIcon,
  MoonIcon,
  PersonIcon,
  PlusIcon,
  QuestionMarkCircledIcon,
  Share2Icon,
  SunIcon,
} from "@radix-ui/react-icons";
import type { WebsiteBrain } from "@/server/website/types";
export type Panel =
  "graph" | "index" | "people" | "questions" | "apps" | "record" | "source";
const navigation = [
  { id: "graph", label: "Graph", icon: Share2Icon },
  { id: "index", label: "Index", icon: LayersIcon },
  { id: "people", label: "Contributors", icon: PersonIcon },
  { id: "questions", label: "Questions", icon: QuestionMarkCircledIcon },
  { id: "apps", label: "Apps", icon: Component1Icon },
] as const;
export function Mark() {
  return (
    <svg
      viewBox="0 0 32 32"
      width="28"
      height="28"
      aria-hidden="true"
      fill="none"
    >
      <rect width="32" height="32" rx="8" fill="currentColor" />
      <g
        stroke="var(--panel)"
        strokeWidth="2.15"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M8 9v10l8 5 8-5V9M12 11.5v5.8l4 2.4 4-2.4v-5.8" />
        <path d="m8 9 4-2.4m8 0L24 9" />
      </g>
    </svg>
  );
}
export function useAppearance() {
  const [mode, set] = useState("System"),
    [shade, setShade] = useState("light");
  useEffect(() => {
    const saved = localStorage.getItem("upbi-appearance");
    if (saved && ["System", "Light", "Dark"].includes(saved)) set(saved);
  }, []);
  useEffect(() => {
    const q = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const next =
        mode === "Dark" || (mode === "System" && q.matches) ? "dark" : "light";
      document.documentElement.dataset.mode = next;
      setShade(next);
    };
    apply();
    q.addEventListener("change", apply);
    return () => q.removeEventListener("change", apply);
  }, [mode]);
  return {
    mode,
    shade,
    cycle: () => {
      const next =
        mode === "System" ? "Dark" : mode === "Dark" ? "Light" : "System";
      set(next);
      localStorage.setItem("upbi-appearance", next);
    },
  };
}
export function Studio({
  name,
  companies = [],
  role,
  panel,
  onPanel,
  onFind,
  onNew,
  onCompany,
  exampleHref = "/?fresh=1",
  homeHref = "/",
  appearance,
  children,
  drawer,
  overlay,
}: {
  name: string;
  companies?: { id: string; name: string }[];
  role: string;
  panel: Panel;
  onPanel: (p: Panel) => void;
  onFind: () => void;
  onNew: () => void;
  onCompany?: (id: string) => void;
  exampleHref?: string;
  homeHref?: string;
  appearance: ReturnType<typeof useAppearance>;
  children: ReactNode;
  drawer?: ReactNode;
  overlay?: ReactNode;
}) {
  const [wide, setWide] = useState(false),
    [menu, setMenu] = useState(false),
    [shortcut, setShortcut] = useState("Ctrl K");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setWide(localStorage.getItem("upbi-nav") === "open");
    if (/mac|iphone|ipad/i.test(navigator.platform)) setShortcut("⌘ K");
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        if (document.querySelector("dialog[open]")) return;
        e.preventDefault();
        onFind();
      }
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
        setMenu(false);
        onPanel("graph");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onFind, onPanel]);
  return (
    <main
      className={
        "studio" + (wide ? " wide" : "") + (drawer ? " has-drawer" : "")
      }
    >
      <header className="studio-header">
        <button
          className="square"
          aria-label={wide ? "Collapse navigation" : "Expand navigation"}
          aria-expanded={wide}
          onClick={() => {
            setWide(!wide);
            localStorage.setItem("upbi-nav", wide ? "closed" : "open");
          }}
          title="Toggle navigation"
        >
          <HamburgerMenuIcon />
        </button>
        <a href={homeHref} aria-label="UPBI home" className="studio-brand">
          <Mark />
          <b>UPBI</b>
        </a>
        <span className="brand-split">/</span>
        <div className="company-picker" ref={ref}>
          <button
            className="company-name"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            {name}
            <ChevronDownIcon />
          </button>
          {menu && (
            <div className="company-menu">
              {companies.map((c) =>
                onCompany ? (
                  <button
                    key={c.id}
                    onClick={() => {
                      setMenu(false);
                      onCompany(c.id);
                    }}
                  >
                    <ActivityLogIcon />
                    {c.name}
                  </button>
                ) : (
                  <a key={c.id} href={"/?company=" + encodeURIComponent(c.id)}>
                    <ActivityLogIcon />
                    {c.name}
                  </a>
                ),
              )}
              <button
                onClick={() => {
                  setMenu(false);
                  onNew();
                }}
              >
                <PlusIcon />
                New company
              </button>
              <a href={exampleHref}>
                <BlendingModeIcon />
                Example brains
              </a>
            </div>
          )}
        </div>
        <div className="header-actions">
          <button
            className="find-button"
            onClick={onFind}
            aria-label="Find a record"
          >
            <MagnifyingGlassIcon />
            <span>Find a record</span>
            <kbd>{shortcut}</kbd>
          </button>
          <a
            className="header-docs"
            href="/contract"
            target="_blank"
            rel="noreferrer"
            title="Protocol documentation"
          >
            Docs <ArrowTopRightIcon />
          </a>
          <button
            className="square"
            title={"Appearance · " + appearance.mode}
            aria-label={"Appearance · " + appearance.mode}
            onClick={appearance.cycle}
          >
            {appearance.mode === "System" ? (
              <DesktopIcon />
            ) : appearance.mode === "Dark" ? (
              <MoonIcon />
            ) : (
              <SunIcon />
            )}
          </button>
        </div>
      </header>
      <div className="studio-body">
        <nav className="studio-nav" aria-label="Workspace navigation">
          {navigation.map(({ id, icon: Icon, label }, i) => (
            <button
              key={id}
              className={"nav-item" + (i === 2 ? " nav-break" : "")}
              data-tip={label}
              aria-label={label}
              aria-pressed={
                panel === id || (id === "graph" && panel === "record")
              }
              onClick={() => onPanel(id)}
            >
              <Icon />
              <span>{label}</span>
            </button>
          ))}
          <div className="rail-end">
            <button
              className="nav-item new-brain"
              aria-label="New company"
              data-tip="New company"
              onClick={onNew}
            >
              <PlusIcon />
              <span>New company</span>
            </button>
            <div className="role-dot" title={role} aria-label={role}>
              <i />
              {wide && <span>{role}</span>}
            </div>
          </div>
        </nav>
        <div className="studio-work">
          {children}
          {drawer}
        </div>
      </div>
      {overlay}
    </main>
  );
}
export function Drawer({
  section,
  onClose,
  children,
}: {
  section: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside className="studio-drawer" aria-label={section}>
      <div className="drawer-top">
        <span>
          <span className="tiny-line" />
          {section}
        </span>
        <button className="square" aria-label="Close drawer" onClick={onClose}>
          <Cross2Icon />
        </button>
      </div>
      <div className="drawer-scroll">{children}</div>
    </aside>
  );
}
export function CanvasHeading({
  title,
  detail,
  status,
  working,
}: {
  title: string;
  detail: string;
  status?: string;
  working?: boolean;
}) {
  return (
    <div className="canvas-caption">
      <div className="canvas-kicker">
        <Share2Icon /> Workspace <ChevronRightIcon /> Graph
      </div>
      <h1>{title}</h1>
      <p role="status" aria-live="polite">
        {status && (
          <>
            <span className={"scan-dot" + (working ? " live" : "")} />
            {status}
            <span className="caption-divider">/</span>
          </>
        )}
        {detail}
      </p>
    </div>
  );
}
export function NodeLegend({ items }: { items: [string, string][] }) {
  return (
    <div className="node-legend" aria-label="Graph legend">
      {items.map(([name, kind]) => (
        <span key={name}>
          <i style={{ background: "var(--" + kind + ")" }} />
          {name}
        </span>
      ))}
    </div>
  );
}
export function Modal({
  children,
  onClose,
  label,
}: {
  children: ReactNode;
  onClose: () => void;
  label: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    d?.showModal();
    d?.querySelector<HTMLInputElement>("#company-input")?.focus();
    return () => d?.close();
  }, []);
  return (
    <dialog
      className="company-dialog"
      ref={dialog}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <button
        className="dialog-close square"
        onClick={onClose}
        aria-label="Close dialog"
      >
        <Cross2Icon />
      </button>
      {children}
    </dialog>
  );
}
export function NewCompany({
  onClose,
  onStart,
  simulation,
}: {
  onClose: () => void;
  onStart?: (b: WebsiteBrain) => void;
  simulation?: {
    samples: readonly { name: string; website: string; category: string }[];
    onScan: (website: string) => void;
  };
}) {
  const [manual, setManual] = useState(false),
    [value, setValue] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <Modal
      label="New company"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="modal-glyph">
        {manual ? <FileTextIcon /> : <GlobeIcon />}
      </div>
      <h1>New company</h1>
      {simulation && (
        <div className="demo-presets" aria-label="Sample businesses">
          {simulation.samples.map((sample) => (
            <button
              type="button"
              key={sample.website}
              aria-pressed={value === sample.website}
              onClick={() => {
                setValue(sample.website);
                setError("");
              }}
            >
              <strong>{sample.name}</strong>
              <small>{sample.category}</small>
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (simulation) {
            try {
              simulation.onScan(value.trim());
            } catch (err) {
              setError((err as Error).message);
            }
            return;
          }
          setBusy(true);
          setError("");
          try {
            const res = await fetch("/onboarding/companies", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(
                manual ? { name: value } : { website: value },
              ),
            });
            const data = await res.json();
            if (!res.ok)
              throw Error(
                data.error?.message ?? "Unable to create the company.",
              );
            if (onStart) onStart(data.brain);
            else
              window.location.assign(
                "/?company=" + encodeURIComponent(data.brain.id),
              );
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <label htmlFor="company-input">
          {manual ? "Company name" : "Company website"}
        </label>
        <div className="website-input">
          {manual ? <FileTextIcon /> : <GlobeIcon />}
          <input
            autoFocus
            required
            key={String(manual)}
            id="company-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete={manual ? "organization" : "url"}
            inputMode={manual ? "text" : "url"}
            placeholder={manual ? "Business name" : "yourcompany.com"}
            maxLength={manual ? 100 : 1500}
          />
        </div>
        {error && (
          <p role="alert" className="studio-error">
            {error}
          </p>
        )}
        <button className="studio-primary" disabled={busy || !value.trim()}>
          {busy
            ? "Opening graph…"
            : manual
              ? "Create company brain"
              : "Scan website"}
          <ArrowRightIcon />
        </button>
      </form>
      <div className="modal-foot">
        {!simulation && (
          <button
            className="text-button"
            disabled={busy}
            onClick={() => {
              setManual(!manual);
              setValue("");
              setError("");
            }}
          >
            {manual ? "Use a website" : "Enter company manually"}
          </button>
        )}
        {simulation && <span>Simulated scan · Sample sites only</span>}
        <a href={simulation ? "/demo/orders" : "/?fresh=1"}>
          {simulation ? "Order demo" : "Example brains"} <ArrowTopRightIcon />
        </a>
      </div>
    </Modal>
  );
}
