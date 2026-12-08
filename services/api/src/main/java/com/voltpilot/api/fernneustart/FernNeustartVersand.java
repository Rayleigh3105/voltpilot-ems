package com.voltpilot.api.fernneustart;

/** Der Weg eines Auftrags zum Broker ({@link FernNeustartPublisher}); im Test ersetzt. */
public interface FernNeustartVersand {

    /** true = der Broker hat den Auftrag (QoS 1) bestätigt. */
    boolean senden(String topic, byte[] nutzlast);
}
