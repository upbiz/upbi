import type { Cadence } from "../schedule-time";
import type {
  AssistantProvider,
  connectorCatalog,
} from "../connections/catalog";

export type ScanScope = "site" | "page";
export type WebsiteSchedule = {
  id: string;
  scope: ScanScope;
  url: string;
  cadence: Cadence;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: "running" | "completed" | "partial" | "failed" | null;
  lastError: string | null;
};

export type Finding = {
  id: string;
  value: string;
  status: "pending" | "accepted" | "dismissed";
  source: string;
  excerpt: string;
  url: string | null;
  author: string;
  connector?: boolean;
  at: string;
};
export type WebRecord = {
  id: string;
  kind: string;
  label: string;
  catalogPath?: readonly [string, string, string, string];
  navigationPath?: readonly [string, string, string, string];
  value: string;
  approved: boolean;
  visibility?: "private" | "grantable";
  revision: number;
  findings: Finding[];
};
export type WebPage = {
  id: string;
  url: string;
  title: string;
  parentId: string | null;
  status: "queued" | "reading" | "read" | "failed";
  error: string | null;
  excerpt: string | null;
};
export type WebsiteRole = "owner" | "contributor" | "editor" | "viewer";
export const websiteRoleLabel = {
  owner: "Owner",
  contributor: "Contributor",
  editor: "Editor",
  viewer: "Viewer",
} satisfies Record<WebsiteRole, string>;
export const canRunWebsiteScan = (role: WebsiteRole) =>
  role === "owner" || role === "contributor";

export type WebsiteBrain = {
  id: string;
  name: string;
  site: string | null;
  url: string | null;
  role: WebsiteRole;
  claimed: boolean;
  run: string;
  scanMode: "assistant" | "shared" | "upbi";
  scanUsesCredits?: boolean;
  scanSchedules?: WebsiteSchedule[];
  connectedSources?: (keyof typeof connectorCatalog)[];
  assistantGrants?: {
    id: string;
    name: AssistantProvider;
    scopes: string[];
    recordCount: number;
    expiresAt: string;
  }[];
  pages: WebPage[];
  records: WebRecord[];
  sourceRelationships?: { from: string; to: string; label: string }[];
  questionId: string;
  deferred: boolean;
  companies: { id: string; name: string }[];
  grants: {
    id: string;
    appName: string;
    readRecordIds: string[];
    expiresAt: string;
  }[];
};
