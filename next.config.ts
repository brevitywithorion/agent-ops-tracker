import type { NextConfig } from "next";

// Static export: the UI is a client-side app served by Cloudflare Workers Static Assets.
// The API lives in worker/index.ts (Cloudflare Worker + D1).
const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
};

export default nextConfig;
