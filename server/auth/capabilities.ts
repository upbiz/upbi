export const capabilities = {
  "brain:read": "Read selected company records",
  "knowledge:propose": "Propose sourced changes for review",
  "source:hubspot-segments":
    "Read HubSpot company segments and submit their companies and ICP drafts for review",
  "scan:write": "Start or continue a website scan",
  "memory:read": "Recall permitted memories",
  "memory:write": "Save private memories or submit them for review",
  "memory:team": "Save memories directly to a delegated team audience",
  "skill:read": "Read approved Skills",
  "skill:propose": "Propose Skills for review",
} as const;
