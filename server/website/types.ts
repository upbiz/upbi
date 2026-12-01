export type Finding = {
  id: string;
  value: string;
  status: "pending" | "accepted" | "dismissed";
  source: string;
  excerpt: string;
  url: string | null;
  author: string;
  at: string;
};
export type WebRecord = {
  id: string;
  kind: string;
  label: string;
  value: string;
  approved: boolean;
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
export type WebsiteBrain = {
  id: string;
  name: string;
  site: string | null;
  url: string | null;
  role: "owner" | "contributor";
  claimed: boolean;
  run: string;
  scanMode: "assistant" | "shared" | "upbi";
  pages: WebPage[];
  records: WebRecord[];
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
