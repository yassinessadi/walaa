// Copies the brand logos Walaa ships from simple-icons (CC0) into walaa/icons/brands.json.
//
//   npm run brand-icons
//
// simple-icons is only a dev tool: the app and the Docker image read the small JSON file,
// never the 16 MB package. To ship another logo, add its slug (https://simpleicons.org) to
// PICKED and run this again. Anyone can also add a logo as a file (Tools → a tool → Icon).

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as all from "simple-icons";

// Every connector in the store and every built-in tool, then services people often connect.
const PICKED = `
google gmail googlesheets googlecalendar googledrive googledocs googlemaps googlemeet googleforms googletranslate
googlechrome googlecloud youtube github gitlab gitea forgejo bitbucket discord telegram whatsapp signal matrix element
mastodon bluesky threads x reddit facebook instagram messenger tiktok pinterest twitch snapchat
wikipedia openstreetmap accuweather theweatherchannel shopify woocommerce wordpress ghost medium substack patreon
etsy ebay aliexpress paypal stripe wise revolut coinbase binance quickbooks xero odoo zoho
jellyfin plex emby kodi radarr sonarr qbittorrent transmission homeassistant nodered openhab
todoist ntfy notion obsidian logseq evernote trello jira confluence asana clickup linear airtable
zapier make n8n ifttt spotify applemusic soundcloud netflix
dropbox box nextcloud immich icloud protonmail protondrive mailchimp hubspot zendesk intercom
figma miro calendly caldotcom typeform zoom
anthropic claude ollama huggingface kaggle deepl libretranslate searxng duckduckgo brave
docker kubernetes portainer proxmox synology truenas tailscale wireguard pihole adguard cloudflare
vercel netlify digitalocean hetzner ovh nginx caddy traefikproxy
supabase firebase mongodb postgresql mysql mariadb redis sqlite elasticsearch grafana prometheus sentry
pagerduty uptimekuma npm pypi python nodedotjs
apple android linux ubuntu debian raspberrypi
gnome libreoffice
`
  .split(/\s+/)
  .filter(Boolean);

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(here, "../node_modules/simple-icons/package.json"), "utf8"));
const bySlug = new Map(
  Object.values(all)
    .filter((x) => x && typeof x === "object" && x.slug)
    .map((x) => [x.slug, x]),
);
const missing = PICKED.filter((s) => !bySlug.has(s));
if (missing.length) {
  console.error(`Not in simple-icons ${pkg.version}: ${missing.join(" ")}`);
  process.exit(1);
}

const icons = {};
for (const slug of [...new Set(PICKED)].sort()) {
  const i = bySlug.get(slug);
  icons[slug] = { title: i.title, hex: i.hex, path: i.path };
}
const out = resolve(here, "../../walaa/icons/brands.json");
const data = {
  source: `simple-icons ${pkg.version} (CC0-1.0, https://simpleicons.org). Brand names and logos belong to their owners.`,
  icons,
};
writeFileSync(out, JSON.stringify(data, null, 0) + "\n", "utf8");
console.log(`${Object.keys(icons).length} logos -> ${out}`);
