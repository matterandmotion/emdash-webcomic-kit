// New comics from every series (RSS). See src/lib/feeds.ts.
import type { APIRoute } from "astro";
import { comicFeedResponse } from "../lib/feeds";

export const GET: APIRoute = (context) => comicFeedResponse(context);
