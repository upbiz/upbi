export type State = "passed" | "pending" | "blocked";
export type CheckKind = "finish" | "installer" | "finance";

export type Policy = {
  id: string;
  revision: number;
  effectiveOn: string | null;
  depositPercent: number;
  dealerException: boolean;
};

export type Order = {
  id: string;
  reference: string;
  revision: number;
  installationDate: string;
  quoteIssuedOn: string;
  signedOn: string | null;
  signedPolicyRevision: number | null;
  customerClass: "retail" | "dealer";
  dealerApproved: boolean;
  clearedPercent: number | null;
  finance: "cleared" | "hold" | "pending";
  financePolicyRevision: number | null;
  finish: "passed" | "failed" | "pending";
  installer: "eligible" | "ineligible" | "pending";
  installerDate: string | null;
};

const owners = {
  finish: "Operations",
  installer: "Scheduling",
  finance: "Finance",
};
const receiptTitles = {
  finish: "Finish inspection",
  installer: "Installer eligibility",
  finance: "Finance clearance",
};

export function applicablePolicy(
  order: Order,
  policies: Policy[],
  asOf: string,
) {
  const current = policies
    .filter((rule) => !rule.effectiveOn || rule.effectiveOn <= asOf)
    .sort(
      (a, b) =>
        (b.effectiveOn ?? "").localeCompare(a.effectiveOn ?? "") ||
        b.revision - a.revision,
    );
  if (order.signedPolicyRevision !== null)
    return current.find((rule) => rule.revision === order.signedPolicyRevision);
  const rule = current.find(
    (candidate) =>
      !order.signedOn ||
      !candidate.effectiveOn ||
      candidate.effectiveOn <= order.signedOn,
  );
  if (
    rule?.effectiveOn &&
    order.quoteIssuedOn < rule.effectiveOn &&
    !(
      order.customerClass === "dealer" &&
      order.dealerApproved &&
      rule.dealerException
    )
  )
    return undefined;
  return rule;
}

export function evaluateInstallation(
  order: Order,
  policies: Policy[],
  date: string,
  asOf: string,
  evaluatedAt: string,
) {
  const rule = applicablePolicy(order, policies, asOf);
  const dealer =
    order.customerClass === "dealer" &&
    order.dealerApproved &&
    rule?.dealerException;
  const threshold = rule && !dealer ? rule.depositPercent : null;
  const check = (
    kind: CheckKind,
    state: State,
    reason: string,
    nextAction: string,
    citesReceipt: boolean,
  ) => ({
    kind,
    state,
    reason,
    owner: owners[kind],
    nextAction,
    evidence: citesReceipt
      ? [
          {
            id: order.id + ":" + kind,
            revision: order.revision,
            label: order.reference + " · " + receiptTitles[kind],
            recordedResult: order[kind],
            serviceDate: kind === "installer" ? order.installerDate : null,
          },
        ]
      : [],
  });
  const finish =
    order.finish === "failed"
      ? check(
          "finish",
          "blocked",
          "inspection_failed",
          "Reinspect the finish and record the result.",
          true,
        )
      : order.finish === "passed"
        ? check(
            "finish",
            "passed",
            "inspection_passed",
            "No further finish action required.",
            true,
          )
        : check(
            "finish",
            "pending",
            "inspection_missing",
            "Record a finish inspection result.",
            false,
          );
  const installer =
    order.installer === "pending"
      ? check(
          "installer",
          "pending",
          "eligibility_missing",
          "Request an installer eligibility check for this date.",
          false,
        )
      : order.installerDate !== date
        ? check(
            "installer",
            "pending",
            "recheck_date",
            "Request a fresh eligibility check for the requested installation date.",
            true,
          )
        : order.installer === "ineligible"
          ? check(
              "installer",
              "blocked",
              "installer_ineligible",
              "Assign and verify an eligible installer.",
              true,
            )
          : check(
              "installer",
              "passed",
              "installer_eligible",
              "No further eligibility action required.",
              true,
            );
  let finance;
  if (order.finance === "hold")
    finance = check(
      "finance",
      "blocked",
      "finance_hold",
      "Ask Finance to resolve the recorded hold.",
      true,
    );
  else if (!rule)
    finance = check(
      "finance",
      "pending",
      "terms_unresolved",
      "Ask Finance which payment terms apply to this order.",
      false,
    );
  else if (
    threshold !== null &&
    order.clearedPercent !== null &&
    order.clearedPercent < threshold
  )
    finance = check(
      "finance",
      "blocked",
      "deposit_short",
      "Confirm that the required " + threshold + "% deposit has cleared.",
      false,
    );
  else if (threshold !== null && order.clearedPercent === null)
    finance = check(
      "finance",
      "pending",
      "deposit_unknown",
      "Confirm cleared funds and record clearance for this order.",
      false,
    );
  else if (
    order.finance !== "cleared" ||
    order.financePolicyRevision !== rule.revision
  )
    finance = check(
      "finance",
      "pending",
      "clearance_missing",
      "Record Finance clearance for this order under its applicable terms.",
      false,
    );
  else
    finance = check(
      "finance",
      "passed",
      "cleared",
      "No further Finance action required.",
      true,
    );
  const checks = [finish, installer, finance];
  return {
    order: {
      id: order.id,
      reference: order.reference,
      revision: order.revision,
    },
    installationDate: date,
    evaluatedAt,
    status: checks.some((entry) => entry.state === "blocked")
      ? ("blocked" as const)
      : checks.every((entry) => entry.state === "passed")
        ? ("checks_met" as const)
        : ("pending" as const),
    dispatchAuthorized: false as const,
    policy: rule
      ? {
          id: rule.id,
          revision: rule.revision,
          effectiveOn: rule.effectiveOn,
          depositPercent: threshold,
          terms: dealer
            ? ("approved_dealer" as const)
            : ("standard_deposit" as const),
          label: "Approved installation payment terms",
        }
      : null,
    checks,
  };
}
