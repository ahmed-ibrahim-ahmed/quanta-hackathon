import type { Config } from '@react-router/dev/config';

export default {
  // Enable true server-side rendering — HTML is assembled on the Cloudflare Edge
  // before sending a single byte to the browser or crawler.
  ssr: true,

  // RR7 framework files live in app/ (entry.client, entry.server, root, routes/)
  // The existing Expo-style files in app/ (tabs, product/[id], etc.) are ignored
  // by RR7 since they follow different naming conventions and aren't in app/routes/.
  appDirectory: 'app',
} satisfies Config;
