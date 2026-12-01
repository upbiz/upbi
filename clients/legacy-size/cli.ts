// A pinned consumer of the published HTTP fixture profile.
const pin = "fixture.audience-size@1.0.0";
async function main() {
  const issuer = new URL(process.env.UPBI_URL!);
  async function read(path: string) {
    const url = new URL(path, issuer);
    if (url.origin !== issuer.origin) throw new Error("Unexpected issuer.");
    const res = await fetch(url, {
      headers: { Authorization: "Bearer " + process.env.UPBI_TOKEN },
      redirect: "error",
    });
    if (!res.ok) throw new Error("UPBI HTTP " + res.status);
    return res.json();
  }
  const manifest = await read("/api/v1/discover");
  const profile = manifest.profiles.find((p: { id: string }) => p.id === pin);
  if (!profile) throw new Error("Pinned profile unavailable.");
  const listing = await read(profile.readHref);
  const rows = await Promise.all(
    listing.items.map((item: { id: string }) =>
      read(
        "/api/v1/records/" +
          encodeURIComponent(item.id) +
          "?profile=" +
          encodeURIComponent(pin),
      ),
    ),
  );
  console.log(JSON.stringify(rows));
}
main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
