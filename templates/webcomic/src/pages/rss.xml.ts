// News posts (RSS). New comics have their own feed at /feed.xml. See src/lib/feeds.ts.
import type { APIRoute } from "astro";
import { newsFeedResponse } from "../lib/feeds";

export const GET: APIRoute = (context) => newsFeedResponse(context);
