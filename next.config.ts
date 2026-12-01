import type { NextConfig } from "next";

// The weekly board lives at "/". Old links to pages it replaced keep working.
const OLD_ROUTES = ["/me", "/actions", "/present", "/lead"];

const nextConfig: NextConfig = {
  async redirects() {
    return OLD_ROUTES.map((source) => ({ source, destination: "/", permanent: false }));
  },
};

export default nextConfig;
