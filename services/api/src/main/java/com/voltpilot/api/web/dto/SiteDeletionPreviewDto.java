package com.voltpilot.api.web.dto;

import java.time.Instant;

/**
 * What deleting a site would remove - shown in the portal's confirm dialog so
 * the customer sees the concrete consequences before typing the site's name
 * (vp-anlage-konzept-n1 E6: the one place that still asks). {@code
 * deviceCount} is the number of boxes the DELETE will deregister along with
 * the site, not a block - the series counts cover the site's recorded
 * history.
 */
public record SiteDeletionPreviewDto(
        int deviceCount,
        long telemetryCount,
        Instant telemetryFrom,
        Instant telemetryTo,
        long forecastCount,
        long scheduleCount,
        long weatherCount) {
}
