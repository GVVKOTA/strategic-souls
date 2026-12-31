import {
  buildPublicCacheHeaders,
  withPublicEdgeCache,
} from "../../../../backend/middleware/edge-cache";
import { database } from "../../../../database/queries/repository";
import {
  EXCHANGES,
  GLOBAL_FINANCIAL_HUBS,
  globalHubSession,
} from "../../../../backend/services/market-data/exchanges";
import { COUNTRY_PROFILES } from "../../../../backend/services/intelligence/news-and-disasters";
import { GEOPOLITICS_MARKET_PATHWAYS } from "../../../../backend/services/market-data/sectors-and-ecosystem";
import {
  getEconomicCalendarEvents,
  getEconomicCalendarEventsFromD1,
} from "../../../../backend/services/market-data/economic-calendar";
import {
  buildEventPulseSignals,
  HANDOFF_REPLAY_STAGES,
  MACRO_TRANSMISSION_HUBS,
  SUPPLY_CHOKEPOINTS,
  type CalendarEventPulseInput,
} from "../../../../backend/engines/macro-exposure";

export const dynamic = "force-dynamic";

const GLOBE_CACHE_TAGS = ["eod-market", "globe", "calendar"] as const;

export async function GET(request: Request): Promise<Response> {
  return await withPublicEdgeCache(
    request,
    { tags: [...GLOBE_CACHE_TAGS], isPrivate: false },
    async () => {
      const nowMs = Date.now();
      let upcomingEvents: CalendarEventPulseInput[] = [];
      try {
        let db = null;
        try {
          db = database();
        } catch {
          db = null;
        }
        const d1Cal = await getEconomicCalendarEventsFromD1(db, {
          range: "upcoming",
          nowMs,
        });
        upcomingEvents = (d1Cal.events ?? []).slice(0, 24).map((ev) => ({
          eventId: ev.eventId,
          canonicalSourceId: ev.canonicalSourceId,
          sourceAgency: ev.sourceAgency,
          primarySourceUrl: ev.primarySourceUrl,
          country: ev.country,
          title: ev.title,
          scheduledAtUTC: ev.scheduledAtUTC,
          scheduledDate: ev.scheduledDate,
          announcedDateOnly: ev.announcedDateOnly,
        }));
      } catch {
        const fallback = getEconomicCalendarEvents({
          range: "upcoming",
          nowMs,
        });
        upcomingEvents = fallback.events.slice(0, 24).map((ev) => ({
          eventId: ev.eventId,
          canonicalSourceId: ev.canonicalSourceId,
          sourceAgency: ev.sourceAgency,
          primarySourceUrl: ev.primarySourceUrl,
          country: ev.country,
          title: ev.title,
          scheduledAtUTC: ev.scheduledAtUTC,
          scheduledDate: ev.scheduledDate,
          announcedDateOnly: ev.announcedDateOnly,
        }));
      }
      const eventPulse = buildEventPulseSignals(upcomingEvents, nowMs);
      return Response.json(
        {
          asOfUTC: new Date(nowMs).toISOString(),
          mode: "2d-vector-default",
          exchanges: EXCHANGES,
          hubs: GLOBAL_FINANCIAL_HUBS.map((hub) => ({
            ...hub,
            session: globalHubSession(hub, nowMs),
          })),
          transmissionHubs: MACRO_TRANSMISSION_HUBS,
          chokepoints: SUPPLY_CHOKEPOINTS,
          handoffStages: HANDOFF_REPLAY_STAGES,
          upcomingCalendarEvents: upcomingEvents,
          eventPulse,
          countries: COUNTRY_PROFILES,
          geopoliticsPathways: GEOPOLITICS_MARKET_PATHWAYS,
        },
        {
          status: 200,
          headers: buildPublicCacheHeaders([...GLOBE_CACHE_TAGS]),
        },
      );
    },
  );
}
