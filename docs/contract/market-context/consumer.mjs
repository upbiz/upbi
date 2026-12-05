// Each instance belongs to one verified issuer, company, app, purpose and audience.
export class MarketView {
  #epoch = 0;
  #timer;
  #auditTimer;
  #deadline = 0;
  #facts = [];
  #audit = [];
  #run = globalThis.crypto.randomUUID();
  #token;
  constructor({
    issuer,
    businessId,
    app,
    token,
    readUrl,
    profile,
    validate,
    fetcher = fetch,
    clock = Date.now,
    onInvalidate = () => {},
  }) {
    const url = new URL(readUrl, issuer);
    if (
      url.origin !== new URL(issuer).origin ||
      !["https:", "http:"].includes(url.protocol) ||
      (url.protocol === "http:" &&
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
      throw Error("Untrusted endpoint");
    Object.assign(this, {
      issuer,
      businessId,
      app,
      readUrl: url.href,
      profile,
      validate,
      fetcher,
      clock,
      onInvalidate,
    });
    this.#token = token;
  }
  #clear() {
    clearTimeout(this.#timer);
    this.#facts = [];
    this.#deadline = 0;
    this.#epoch++;
    this.onInvalidate();
  }
  disconnect() {
    this.#clear();
    this.#token = null;
    this.#receipt("disconnect");
  }
  #receipt(action) {
    this.#audit.push({
      run: this.#run,
      at: this.clock(),
      action,
      outcome: "purged",
    });
    this.#expireAudit();
  }
  #expireAudit() {
    clearTimeout(this.#auditTimer);
    const now = this.clock(),
      retention = 30 * 86400000;
    this.#audit = this.#audit.filter((r) => now - r.at < retention);
    if (this.#audit.length) {
      this.#auditTimer = setTimeout(
        () => this.#expireAudit(),
        Math.min(2147000000, Math.max(1, this.#audit[0].at + retention - now)),
      );
      this.#auditTimer.unref?.();
    }
  }
  receipts() {
    this.#expireAudit();
    return structuredClone(this.#audit);
  }
  async refresh() {
    const before = this.#facts.map((a) =>
      JSON.stringify([a.id, a.revision, a.rights]),
    );
    this.#clear();
    const epoch = this.#epoch,
      start = this.clock();
    if (!this.#token) throw Error("Disconnected");
    try {
      const res = await this.fetcher(this.readUrl, {
        headers: { Authorization: "Bearer " + this.#token },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw Error("Unavailable");
      const data = await res.json();
      if (epoch !== this.#epoch) throw Error("Superseded");
      if (
        !this.validate(data) ||
        data.profile !== this.profile ||
        data.issuer !== this.issuer ||
        data.businessId !== this.businessId ||
        data.grant.app !== this.app ||
        data.grant.purpose !== "team-recommendations" ||
        data.grant.audience !== "owner-team" ||
        !Array.isArray(data.assertions)
      )
        throw Error("Unusable response");
      this.#deadline = Math.min(
        start + 55000,
        Date.parse(data.grant.expiresAt),
      );
      if (!Number.isFinite(this.#deadline) || this.#deadline <= this.clock())
        throw Error("Expired");
      const eligible = data.assertions.filter(
        (a) =>
          !a.requiredExtensions?.length &&
          a.scope !== "unknown" &&
          a.certainty !== "ambiguous" &&
          a.review !== "disputed",
      );
      const parents = new Set(
        eligible
          .filter((a) =>
            ["offering.service", "offering.product"].includes(a.term),
          )
          .map((a) => a.id),
      );
      this.#facts = eligible.filter(
        (a) => !a.offeringId || parents.has(a.offeringId),
      );
      const current = new Set(
        this.#facts.map((a) => JSON.stringify([a.id, a.revision, a.rights])),
      );
      if (before.some((key) => !current.has(key))) this.#receipt("withdraw");
      this.#timer = setTimeout(() => {
        this.#clear();
        this.#receipt("expire");
      }, this.#deadline - this.clock());
      this.#timer.unref?.();
    } catch (e) {
      if (epoch === this.#epoch) {
        this.#clear();
        this.#receipt("revalidate");
      }
      throw e;
    }
  }
  // Queue an operation, never a recommendation, explanation, or copy of a private fact.
  // Both evaluation and final delivery request current authority. No idle polling.
  #derive(use, compute) {
    if (!["evaluate", "display"].includes(use)) throw Error("Unsupported use");
    if (this.clock() >= this.#deadline) throw Error("Expired");
    const usable = this.#facts.filter((a) => a.rights.includes(use));
    const parents = new Set(
      usable
        .filter((a) =>
          ["offering.service", "offering.product"].includes(a.term),
        )
        .map((a) => a.id),
    );
    const epoch = this.#epoch;
    const result = compute(
      structuredClone(
        usable.filter((a) => !a.offeringId || parents.has(a.offeringId)),
      ),
    );
    if (result && typeof result.then === "function")
      throw Error("Derivation must be synchronous");
    if (epoch !== this.#epoch || this.clock() >= this.#deadline)
      throw Error("Expired");
    return result;
  }
  async evaluate(use, compute) {
    await this.refresh();
    return this.#derive(use, compute);
  }
  async deliver(compute, send) {
    await this.refresh();
    return send(this.#derive("display", compute));
  }
}
