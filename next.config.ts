import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  async redirects() {
    return [
      { source: "/review/onboarding.html", destination: "/", permanent: true },
    ];
  },
  poweredByHeader: false,
  serverExternalPackages: ["pg"],
  outputFileTracingIncludes: { "/contract/*": ["./docs/contract/**/*"] },
};
export default config;
