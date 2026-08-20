import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  // The production host has one vCPU and limited RAM. Without this, Next can
  // inherit the Docker host's CPU count and start too many build workers.
  experimental: {
    cpus: 1,
  },
};

export default nextConfig;
