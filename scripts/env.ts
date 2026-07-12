/**
 * Load env for the CLI scripts.
 *
 * Next.js reads .env.local automatically, but the scripts run outside Next, and
 * dotenv on its own only looks at .env. Load both here (.env.local wins) so the
 * scripts and the app never disagree about where the credentials live.
 */
import { config } from "dotenv";

config({ path: ".env.local" });
config({ path: ".env" });
