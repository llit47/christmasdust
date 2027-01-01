# Changelog

## Unreleased

- Ask Steam one question at a time beside live refreshes, because bursts returned silent empty lists, and query one rotating region per cycle.
- Refresh restored servers immediately after a restart.
- Report `degraded` only for outdated results or failed saves, not for every silent server or capped Steam list.
- Hide servers whose player count moves by at most two players over 24 hours without emptying, except servers that declare several bots, with a visible count and a button to show them.
- Recognize Navidad, Crăciun, Świąteczne/Świąteczny and Новогодний in server names.
- Query seasonal names and maps before broad Steam regions, and stop counting a search without matches as a Steam failure.
- Wait briefly for player history before the first list so the player total and order do not jump.
- Require 40 MiB of free space before a native update and report available space before and after deployment.

- Serve CSS and JavaScript from content-addressed URLs so CDN and browser caches cannot mix releases.
- Keep server cards compact on phones: limit long names to two lines and give names the full width in landscape.
- After a successful native update, retain the current and two previous releases and report removal of older releases.

- Retain transaction backups on failed rollback and report interrupted updates as failures.
- Reject overlapping storage paths and prefer joinable servers when suppressing repeated names.
- Update body-parser, http-cache-semantics and qs within existing dependency ranges.

- Preserve fresh live names and maps during Steam discovery so conflicting metadata cannot hide or revive a server.
- Show declared bots and label player counts that barely change in 24 hours, without claiming a server is fake. Rank them lower, leave them out of the player total and offer a filter to hide them.
- Put joinable servers with probable players first in Recommended.
- Keep saved map and country filters when no current server matches, and add a filter reset.
- Keep the last list through a brief connection failure, show unavailable favorites in the Favorites view and stop skipping history refreshes.
- Shorten the heading, filters and server cards, with collapsible filters on phones.
- Expand the vetted map catalog with two strong Xmas maps and five probable winter maps from the observed LEGION-CS rotation.

## 0.4.0

- Persist seven days of measured five-minute player samples per endpoint in a separate built-in SQLite store, with safe native update paths and no additional game queries.
- Add a separate 24-hour player-history API with 48 half-hour averages and explicit gaps.
- Show compact accessible SVG sparklines beside player counts, fetched every five minutes without adding card height.

## 0.3.0

- Add bounded Valve Master UDP discovery alongside Steam Web API discovery.
- Require live GameDig verification before showing master-only candidates.
- Hide servers reporting more than 32 slots.
- Hide suspicious groups with identical live server manifests, while protecting established and curated servers.
- Recycle unverified master candidates after three consecutive failed live queries.
- Rate-limit master queries and bound discovery time, with rotating coverage and safe handling of partial failures.

## 0.2.0

- Persist browser search, filters, and sort preferences locally, with safe fallback when server options change.
- Add personal Hidden servers with endpoint-aware grouping and restore controls; favorites remain independent.
- Keep the compact browser focused on online, fresh servers, with manual country filtering, optional local distance sorting, and last-update time.

## 0.1.0

Initial Christmas server browser: Steam discovery, GameDig monitoring, resilient snapshots, configurable classification, private location ranking, favorites, native installation and rollback updates.

- Score Christmas relevance from explicit name/tag/description and map evidence; require corroboration for probable maps and reject generic snow-only matches.
- Add a vetted Christmas map catalog and bounded exact-map discovery alongside regional and name searches.
- Version detection configuration and migrate legacy operator files transactionally during native updates.
- Show server countries from a local City MMDB when configured, explain unavailable country filtering, and add a frontend-only Hide empty servers control.
- Add `sudo christmasdust setup-geoip` for native MaxMind download, protected configuration, periodic refresh and app reload.
- Group strongly matching live A2S endpoints into one public result while retaining every monitored endpoint.
