package com.voltpilot.ingest;

/** A v1 message whose {@code ts} the measurement-time rule refuses, counted apart from a malformed one. */
class MesszeitAbgewiesen extends InvalidTelemetryException {

    MesszeitAbgewiesen(String message) {
        super(message);
    }
}
