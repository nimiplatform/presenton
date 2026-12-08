import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseAppManifestV2,
  projectShellBootstrapFromManifest,
} from "@nimiplatform/app-tools/vite";

const nextjsRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(nextjsRoot, "../..");
const desktopShellBootstrap = projectShellBootstrapFromManifest(
  parseAppManifestV2(readFileSync(path.join(repoRoot, "nimi.app.yaml"), "utf8")),
  { carrier: "native" },
);
const isElectronBuild = process.env.PRESENTON_ELECTRON_BUILD === "true";
const isElectronRuntime = process.env.PRESENTON_ELECTRON === "true";

const nextConfig = {
  reactStrictMode: false,
  env: {
    NEXT_PUBLIC_NIMI_SHELL_BOOTSTRAP: JSON.stringify(desktopShellBootstrap),
  },
  distDir: process.env.PRESENTON_WEB === 'true' ? '.next-web' : process.env.NODE_ENV === "production" ? ".next-production" : ".next-build",
  output: "standalone",
  // Text repair, icon indexing and media Jobs outlive Next's 30-second proxy
  // default. Keep the supervised business stream connected with a finite budget.
  experimental: {
    // Installed renderers must keep the signed application directory read-only.
    isrFlushToDisk: !isElectronBuild,
    proxyTimeout: 600_000,
    agentUpgrade: "security",
  },
  outputFileTracingRoot: path.resolve(nextjsRoot, "../.."),
  outputFileTracingExcludes: {
    "/*": ["../../.nimi/**/*", "../../.cache/**/*", "../fastapi/**/*",
      "../../resources/**/*", "../../electron/**/*", "../../presentation-export/**/*"],
  },
  turbopack: {
    root: path.resolve(nextjsRoot, "../.."),
  },
  async headers() {
    return [
      {
        source: "/vendor/fonts/:path*",
        // Sandboxed template and community previews load public fonts from an opaque origin.
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
    ];
  },
  ...(process.env.NODE_ENV !== "production"
    ? {
        allowedDevOrigins: [
          "127.0.0.1",
          "localhost",
        ],
      }
    : {}),

  images: {
    // A packaged Electron app is installed under a read-only directory such as
    // /opt/Presenton. Next's optimizer writes to <distDir>/cache, so emit direct
    // image URLs for that build instead of attempting runtime cache writes.
    unoptimized: isElectronBuild || isElectronRuntime || process.env.PRESENTON_WEB === 'true',
    remotePatterns: [
      {
        protocol: "https",
        hostname: "pub-7c765f3726084c52bcd5d180d51f1255.r2.dev",
      },
      {
        protocol: "https",
        hostname: "pptgen-public.ap-south-1.amazonaws.com",
      },
      {
        protocol: "https",
        hostname: "pptgen-public.s3.ap-south-1.amazonaws.com",
      },
      {
        protocol: "https",
        hostname: "img.icons8.com",
      },
      {
        protocol: "https",
        hostname: "present-for-me.s3.amazonaws.com",
      },
      {
        protocol: "https",
        hostname: "yefhrkuqbjcblofdcpnr.supabase.co",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "picsum.photos",
      },
      {
        protocol: "https",
        hostname: "unsplash.com",
      },
    ],
  },
};

export default nextConfig;
