import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  async redirects() {
    return [
      { source: "/review/onboarding.html", destination: "/", permanent: true },
    ];
  },
  async rewrites() {
    return [
      { source: "/welcome", destination: "/site/index.html" },
      { source: "/demo/orders", destination: "/site/demo/index.html" },
      { source: "/self-host", destination: "/site/self-host/index.html" },
      { source: "/docs/self-host", destination: "/site/self-host/index.html" },
    ];
  },
  poweredByHeader: false,
  serverExternalPackages: ["pg"],
  outputFileTracingIncludes: { "/contract/*": ["./docs/contract/**/*"] },
};
export default config;
