/// <reference types="astro/client" />

type Runtime = import('@astrojs/cloudflare').Runtime<{
  GITHUB_TOKEN?: string;
  ADMIN_PASSWORD?: string;
}>;

declare namespace App {
  interface Locals extends Runtime {}
}
