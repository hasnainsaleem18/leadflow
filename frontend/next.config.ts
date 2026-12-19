import type { NextConfig } from "next";

import { framingHeaders } from "./lib/embed/headers";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: async () => framingHeaders,
};

export default nextConfig;
