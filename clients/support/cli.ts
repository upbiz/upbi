import { support } from "./index";
import { parseArgs } from "node:util";

async function main() {
  const { values } = parseArgs({
    options: {
      list: { type: "boolean" },
      "company-contact": { type: "boolean" },
      "show-minimums": { type: "boolean" },
      offering: { type: "string" },
      location: { type: "string" },
      guests: { type: "string" },
      "pickup-at": { type: "string" },
    },
  });
  if (!process.env.UPBI_URL || !process.env.UPBI_TOKEN)
    throw new Error(
      "Set UPBI_URL and UPBI_TOKEN to the issuer and this client’s bearer.",
    );
  const client = support(process.env.UPBI_URL, process.env.UPBI_TOKEN);
  if (values["company-contact"]) {
    console.log(JSON.stringify(await client.companyAnswer(), null, 2));
    return;
  }
  if (values.list) {
    const v = await client.read();
    console.log(
      JSON.stringify(
        {
          business: v.business,
          offerings: v.offerings,
          locations: v.locations,
        },
        null,
        2,
      ),
    );
    return;
  }
  const result = await client.run({
    offeringId: values.offering ?? "",
    locationId: values.location ?? "",
    guestCount: Number(values.guests),
    pickupAt: values["pickup-at"],
  });
  const output = values["show-minimums"]
    ? { ...result, authorizedMinimums: (await client.readMinimums()).items }
    : result;
  console.log(JSON.stringify(output, null, 2));
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
