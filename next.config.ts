import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 是原生模組，不要讓 Next 打包它
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
