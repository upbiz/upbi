export const connectorCatalog = {
  drive: {
    name: "Google Drive",
    description: "Selected files, policies, and procedures",
    category: "Documents",
  },
  hubspot: {
    name: "HubSpot",
    description: "Companies, deal outcomes, and segments",
    category: "CRM",
  },
  stripe: {
    name: "Stripe",
    description: "Subscription outcomes by recurring price",
    category: "Finance",
  },
  quickbooks: {
    name: "QuickBooks Online",
    description: "Monthly profit and loss",
    category: "Finance",
  },
  notion: {
    name: "Notion",
    description: "Pages shared with the integration",
    category: "Documents",
  },
  gmail: {
    name: "Gmail",
    description: "Subject lines and dates from a selected label",
    category: "Email",
  },
  outlook: {
    name: "Outlook",
    description: "Subject lines and dates from a selected folder",
    category: "Email",
  },
  salesforce: {
    name: "Salesforce",
    description: "Closed opportunity outcomes",
    category: "CRM",
  },
  slack: {
    name: "Slack",
    description: "Messages from a selected public channel joined by the app",
    category: "Messaging",
  },
  teams: {
    name: "Microsoft Teams",
    description: "Recent posts from a selected standard channel",
    category: "Messaging",
  },
} as const;
export const resourceProviders = [
  "notion",
  "gmail",
  "outlook",
  "slack",
  "teams",
] as const;
export type ResourceProvider = (typeof resourceProviders)[number];
export type ResourceChoice = { id: string; name: string };
export const resourceImports = {
  "notion-pages": {
    provider: "notion",
    label: "Notion page",
    selection: "Page",
  },
  "gmail-label": {
    provider: "gmail",
    label: "Gmail label",
    selection: "Label",
  },
  "outlook-folder": {
    provider: "outlook",
    label: "Outlook folder",
    selection: "Folder",
  },
  "slack-channel": {
    provider: "slack",
    label: "Slack channel",
    selection: "Public channel",
  },
  "teams-channel": {
    provider: "teams",
    label: "Teams channel",
    selection: "Standard channel",
  },
} as const;
export type ResourceImport = keyof typeof resourceImports;
export const assistantProviders = ["ChatGPT", "Claude"] as const;
export type AssistantProvider = (typeof assistantProviders)[number];
