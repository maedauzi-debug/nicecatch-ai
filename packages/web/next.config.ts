import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  turbopack: {
    // モノレポルート（ロックファイルはpackages/webではなくルートにある）
    root: path.join(__dirname, "../.."),
  },
};

export default nextConfig;
